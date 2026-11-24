//! Attention (W3-11; brief §8.4, §8.8; docs/design/attention.md): Windows notifications when
//! a chat needs the user or finished while the window is not focused, and the taskbar
//! overlay with the number of cards that wait.
//!
//! - **When.** The UI decides (it sees the cards, the background work and the window
//!   focus) and asks with ids only: [`attention_notify`] takes a kind, a chat and, for a
//!   card, its request. A notification is shown only with its switch on (Settings ›
//!   Notifications) and only while the main window is not focused (checked here again).
//! - **What it says** ([`toast_text`]), built here from the store, never from text the UI
//!   sends: the chat's name and, for a card, its kind and tool name (the card's title).
//!   Nothing of the tool input, a command, a path or a prompt is read. A chat's stored
//!   title counts as its name only after a rename: a title taken from the first prompt is
//!   prompt text, so such a chat is "Chat in <project>".
//! - **A click** only brings the window forward and emits [`AttentionActivated`] with the
//!   chat and the card; the UI opens them. Nothing here answers a card, writes to a CLI or
//!   changes a setting (brief §8.4: no approve from a toast; hard constraints 4 and 11).
//! - **The badge** ([`attention_badge`]): the count as an overlay icon on the taskbar
//!   button, drawn here ([`badge_icon`]); 0, or its switch off, clears it.
//! - **AppUserModelID.** Release builds use the bundle identifier, which the installer's
//!   Start menu shortcut carries. Debug builds use Windows PowerShell's, as Tauri's own
//!   notification plugin does in development: an unpackaged build has no registered id,
//!   and registering one would write the registry. Dardanus's notifications leave the Action
//!   Center when the app exits ([`clear_on_exit`]): a click on one then would start the app
//!   behind the id (PowerShell, in a debug build) instead of opening anything.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use dardanus_core::{EventKind, InteractionKind, RequestId, SessionId};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, State};
use tauri_specta::Event as _;

use crate::runtime::{CommandError, Runtime};
use crate::settings::{SettingKey, flag};
use crate::window::MAIN_LABEL;

/// Toasts whose click is still known (older ones open nothing).
const MAX_TARGETS: usize = 64;
/// The longest chat name a toast shows.
const MAX_NAME: usize = 60;
/// The longest tool or server name a toast shows.
const MAX_TOOL: usize = 48;
/// The size of the taskbar overlay icon (Windows scales it to the small-icon size).
const BADGE: u32 = 32;
/// Windows PowerShell's AppUserModelID (debug builds; see the module docs).
#[cfg(all(windows, debug_assertions))]
const DEV_AUMID: &str = r"{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe";

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// What a notification is about.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum NotifyKind {
    /// A card opened (a permission, a question, a plan, an elicitation).
    NeedsYou,
    /// A turn ended and no background task is left.
    Finished,
}

impl NotifyKind {
    fn setting(self) -> SettingKey {
        match self {
            NotifyKind::NeedsYou => SettingKey::NotificationsNeedsYou,
            NotifyKind::Finished => SettingKey::NotificationsFinished,
        }
    }

    /// The Action Center group (Dardanus's own name: debug builds share PowerShell's id).
    fn group(self) -> &'static str {
        match self {
            NotifyKind::NeedsYou => "dardanus.needsYou",
            NotifyKind::Finished => "dardanus.finished",
        }
    }
}

/// What [`attention_notify`] did.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum NotifyOutcome {
    Shown,
    /// The main window is focused: the user is looking.
    Focused,
    /// The kind's switch is off.
    Off,
    /// The card is not open any more.
    NotOpen,
    /// No notifications on this platform.
    #[cfg_attr(windows, allow(dead_code))]
    Unsupported,
    /// Windows refused it (logged).
    Failed,
}

/// Emitted (event name `attention-activated`) when the user clicks a notification: the UI
/// opens the chat and, with `requestId`, scrolls to the card. It carries no decision.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct AttentionActivated {
    pub session_id: SessionId,
    pub request_id: Option<RequestId>,
}

/// A notification's two lines.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ToastText {
    pub title: String,
    pub body: String,
}

/// What a notification may name about its chat.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ChatName<'a> {
    /// The stored title.
    pub title: &'a str,
    /// The chat was renamed (`chatRenamed`): its title is its name, not prompt text.
    pub renamed: bool,
    /// The project's name.
    pub project: &'a str,
}

/// Text as a notification shows it: control, format and bidirectional characters dropped,
/// whitespace runs folded to one space, cut to `max` characters.
fn clean(text: &str, max: usize) -> String {
    let mut out = String::new();
    let mut space = false;
    for c in text.chars() {
        let hidden = c.is_control()
            || matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}');
        if hidden && !c.is_whitespace() {
            continue;
        }
        if c.is_whitespace() {
            space = !out.is_empty();
            continue;
        }
        if space {
            out.push(' ');
            space = false;
        }
        out.push(c);
    }
    if out.chars().count() > max {
        let mut cut: String = out.chars().take(max.saturating_sub(1)).collect();
        cut.truncate(cut.trim_end().len());
        cut.push('…');
        return cut;
    }
    out
}

/// A tool's name as a notification shows it: its leading run of `A-Z a-z 0-9 _ . : -` (a
/// name, never an argument), `mcp__server__tool` as "tool (server)", at most [`MAX_TOOL`]
/// characters.
fn tool_label(name: &str) -> Option<String> {
    let safe = |s: &str| -> String {
        s.trim()
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | ':' | '-'))
            .take(MAX_TOOL)
            .collect()
    };
    let label = match name.strip_prefix("mcp__").and_then(|rest| rest.split_once("__")) {
        Some((server, tool)) if !safe(server).is_empty() && !safe(tool).is_empty() => {
            format!("{} ({})", safe(tool), safe(server))
        }
        _ => safe(name),
    };
    (!label.is_empty()).then(|| clean(&label, MAX_TOOL))
}

/// The chat as a notification names it (see the module docs).
fn chat_label(chat: &ChatName<'_>) -> String {
    let title = clean(chat.title, MAX_NAME);
    if chat.renamed && !title.is_empty() {
        return title;
    }
    let project = clean(chat.project, MAX_NAME - 8);
    if project.is_empty() { "A chat".to_string() } else { format!("Chat in {project}") }
}

/// A notification's text: the chat's name, and what happened. For a card, `card` is its
/// kind and its title (the tool or the server); nothing else of the card is read.
pub(crate) fn toast_text(kind: NotifyKind, chat: &ChatName<'_>, card: Option<(&InteractionKind, &str)>) -> ToastText {
    let body = match (kind, card) {
        (NotifyKind::Finished, _) => "Finished".to_string(),
        (NotifyKind::NeedsYou, Some((InteractionKind::Permission, tool))) => match tool_label(tool) {
            Some(tool) => format!("{tool} needs your approval"),
            None => "A tool needs your approval".to_string(),
        },
        (NotifyKind::NeedsYou, Some((InteractionKind::Question, _))) => "A question waits for your answer".to_string(),
        (NotifyKind::NeedsYou, Some((InteractionKind::PlanApproval, _))) => "A plan waits for your review".to_string(),
        (NotifyKind::NeedsYou, Some((InteractionKind::Elicitation, server))) => match tool_label(server) {
            Some(server) => format!("{server} asks for your input"),
            None => "An MCP server asks for your input".to_string(),
        },
        (NotifyKind::NeedsYou, _) => "Waiting for you".to_string(),
    };
    ToastText { title: chat_label(chat), body }
}

/// The taskbar overlay for `count` cards: an amber disc with the count in black ("9+"
/// above 9), RGBA, [`BADGE`] pixels square; `None` at 0 (no overlay).
pub(crate) fn badge_icon(count: u32) -> Option<Vec<u8>> {
    if count == 0 {
        return None;
    }
    // 5x7 digits and a plus, one row per byte (bit 4 is the left column).
    const GLYPHS: [[u8; 7]; 11] = [
        [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
        [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
        [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
        [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
        [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
        [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
        [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
        [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
        [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
        [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
        [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00],
    ];
    const AMBER: [u8; 3] = [0xf5, 0xa5, 0x24];
    let size = BADGE as usize;
    let mut rgba = vec![0u8; size * size * 4];
    // The disc, with a one-pixel soft edge.
    let c = (size as f32 - 1.0) / 2.0;
    let r = size as f32 / 2.0 - 0.5;
    for y in 0..size {
        for x in 0..size {
            let d = ((x as f32 - c).powi(2) + (y as f32 - c).powi(2)).sqrt();
            let a = (r - d + 0.5).clamp(0.0, 1.0);
            let i = (y * size + x) * 4;
            rgba[i..i + 3].copy_from_slice(&AMBER);
            rgba[i + 3] = (a * 255.0).round() as u8;
        }
    }
    let glyphs: Vec<usize> = if count > 9 { vec![9, 10] } else { vec![count as usize] };
    let scale = if glyphs.len() == 1 { 3 } else { 2 };
    let gap = scale;
    let width = glyphs.len() * 5 * scale + (glyphs.len() - 1) * gap;
    let height = 7 * scale;
    let (x0, y0) = ((size - width) / 2, (size - height) / 2);
    for (n, g) in glyphs.iter().enumerate() {
        let left = x0 + n * (5 * scale + gap);
        for (row, bits) in GLYPHS[*g].iter().enumerate() {
            for col in 0..5 {
                if bits & (0x10 >> col) == 0 {
                    continue;
                }
                for dy in 0..scale {
                    for dx in 0..scale {
                        let (x, y) = (left + col * scale + dx, y0 + row * scale + dy);
                        let i = (y * size + x) * 4;
                        rgba[i..i + 4].copy_from_slice(&[0, 0, 0, 0xff]);
                    }
                }
            }
        }
    }
    Some(rgba)
}

/// The tag that keeps one notification per chat and kind in the Action Center (Windows
/// takes 64 characters; a hash keeps the chat id out of it).
fn tag_of(session: &SessionId) -> String {
    let digest = Sha256::digest(session.as_str().as_bytes());
    digest.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// The notifications shown in this run whose click is still known, and the badge shown.
#[derive(Default)]
pub struct Attention {
    next: AtomicU64,
    targets: Mutex<VecDeque<(u64, AttentionActivated)>>,
    /// The badge on the taskbar now (None: never set in this run).
    badge: Mutex<Option<u32>>,
    /// The shown notifications, kept so their click handlers stay registered.
    #[cfg(windows)]
    shown: Mutex<VecDeque<windows::UI::Notifications::ToastNotification>>,
}

impl Attention {
    fn remember(&self, target: AttentionActivated) -> u64 {
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let mut targets = lock(&self.targets);
        targets.push_back((id, target));
        while targets.len() > MAX_TARGETS {
            targets.pop_front();
        }
        id
    }

    fn target(&self, id: u64) -> Option<AttentionActivated> {
        lock(&self.targets).iter().find(|(n, _)| *n == id).map(|(_, t)| t.clone())
    }
}

/// The user clicked notification `id`: the window comes forward and the UI opens the chat
/// (and the card). This is the only thing a click does.
fn activated(app: &AppHandle, attention: &Attention, id: u64) {
    let Some(target) = attention.target(id) else {
        tracing::debug!(id, "a notification from earlier was clicked; it opens nothing");
        return;
    };
    if let Some(window) = app.get_webview_window(MAIN_LABEL) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    if let Err(e) = target.emit(app) {
        tracing::warn!(error = %e, "cannot send a notification click");
    }
}

/// The main window has the focus (and is not minimized).
fn window_focused(app: &AppHandle) -> bool {
    app.get_webview_window(MAIN_LABEL)
        .is_some_and(|w| w.is_focused().unwrap_or(false) && !w.is_minimized().unwrap_or(false))
}

/// The text for a chat (and a card), from the store; `Ok(None)` when the card is not open.
fn text_for(
    rt: &Runtime,
    kind: NotifyKind,
    session_id: &SessionId,
    request_id: Option<&RequestId>,
) -> Result<Option<ToastText>, CommandError> {
    let db = rt.db()?;
    let session =
        db.get_session(session_id)?.ok_or_else(|| CommandError::not_found(format!("no chat {session_id}")))?;
    let renamed = db.latest_of_kind(session_id, &EventKind::Other("chatRenamed".into()))?.is_some();
    let project = db.get_project(&session.project_id)?.map(|p| p.name).unwrap_or_default();
    let chat = ChatName { title: &session.title, renamed, project: &project };
    let card = match (kind, request_id) {
        (NotifyKind::NeedsYou, Some(id)) => {
            let open = db.open_interactions(Some(session_id))?;
            match open.into_iter().find(|r| &r.id == id) {
                Some(r) => Some((r.kind, r.title)),
                None => return Ok(None),
            }
        }
        (NotifyKind::NeedsYou, None) => return Err(CommandError::invalid("a needs-you notification names its card")),
        (NotifyKind::Finished, _) => None,
    };
    Ok(Some(toast_text(kind, &chat, card.as_ref().map(|(k, t)| (k, t.as_str())))))
}

#[cfg(windows)]
fn aumid(app: &AppHandle) -> String {
    #[cfg(debug_assertions)]
    {
        let _ = app;
        DEV_AUMID.to_string()
    }
    #[cfg(not(debug_assertions))]
    {
        app.config().identifier.clone()
    }
}

/// Shows one notification (Windows); its click calls [`activated`].
#[cfg(windows)]
fn show(app: &AppHandle, attention: &Arc<Attention>, text: &ToastText, tag: &str, group: &str, id: u64) -> bool {
    use windows::Data::Xml::Dom::XmlDocument;
    use windows::Foundation::TypedEventHandler;
    use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};
    use windows::core::HSTRING;

    // The template holds no text of ours: the two lines go in as text nodes, never as XML.
    const TEMPLATE: &str = r#"<toast activationType="foreground" launch="dardanus"><visual><binding template="ToastGeneric"><text hint-maxLines="1"></text><text></text></binding></visual></toast>"#;
    let handle = app.clone();
    let state = Arc::clone(attention);
    let result = (|| -> windows::core::Result<ToastNotification> {
        let doc = XmlDocument::new()?;
        doc.LoadXml(&HSTRING::from(TEMPLATE))?;
        let lines = doc.GetElementsByTagName(&HSTRING::from("text"))?;
        for (i, line) in [&text.title, &text.body].into_iter().enumerate() {
            let node = lines.Item(i as u32)?;
            node.AppendChild(&doc.CreateTextNode(&HSTRING::from(line.as_str()))?)?;
        }
        let toast = ToastNotification::CreateToastNotification(&doc)?;
        toast.SetTag(&HSTRING::from(tag))?;
        toast.SetGroup(&HSTRING::from(group))?;
        toast.Activated(&TypedEventHandler::new(move |_, _| {
            activated(&handle, &state, id);
            Ok(())
        }))?;
        ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(aumid(app)))?.Show(&toast)?;
        Ok(toast)
    })();
    match result {
        Ok(toast) => {
            let mut shown = lock(&attention.shown);
            shown.push_back(toast);
            while shown.len() > MAX_TARGETS {
                shown.pop_front();
            }
            true
        }
        Err(e) => {
            tracing::warn!(error = %e, "Windows did not show the notification");
            false
        }
    }
}

/// Removes this app's notifications from the Action Center (at exit; Windows only).
pub fn clear_on_exit(app: &AppHandle) {
    #[cfg(windows)]
    {
        use windows::UI::Notifications::ToastNotificationManager;
        use windows::core::HSTRING;
        let id = HSTRING::from(aumid(app));
        let result = ToastNotificationManager::History().and_then(|history| {
            for kind in [NotifyKind::NeedsYou, NotifyKind::Finished] {
                history.RemoveGroupWithId(&HSTRING::from(kind.group()), &id)?;
            }
            Ok(())
        });
        if let Err(e) = result {
            tracing::debug!(error = %e, "cannot clear the notifications");
        }
    }
    #[cfg(not(windows))]
    let _ = app;
}

/// A notification that a chat needs the user (`requestId`: its open card) or finished.
/// Shown only with the kind's switch on and while the main window is not focused; the
/// text names only the chat and the tool (module docs). A read of the store; nothing
/// reaches a CLI.
#[tauri::command]
#[specta::specta]
pub async fn attention_notify(
    rt: State<'_, Arc<Runtime>>,
    attention: State<'_, Arc<Attention>>,
    app: AppHandle,
    kind: NotifyKind,
    session_id: SessionId,
    request_id: Option<RequestId>,
) -> Result<NotifyOutcome, CommandError> {
    if !flag(&rt.store, kind.setting(), true) {
        return Ok(NotifyOutcome::Off);
    }
    if window_focused(&app) {
        return Ok(NotifyOutcome::Focused);
    }
    let rt = Arc::clone(&rt);
    let attention = Arc::clone(&attention);
    tauri::async_runtime::spawn_blocking(move || {
        let Some(text) = text_for(&rt, kind, &session_id, request_id.as_ref())? else {
            return Ok(NotifyOutcome::NotOpen);
        };
        let tag = tag_of(&session_id);
        let id = attention.remember(AttentionActivated { session_id, request_id });
        #[cfg(windows)]
        {
            if show(&app, &attention, &text, &tag, kind.group(), id) {
                tracing::info!(kind = kind.group(), "notification shown");
                Ok(NotifyOutcome::Shown)
            } else {
                Ok(NotifyOutcome::Failed)
            }
        }
        #[cfg(not(windows))]
        {
            let _ = (app, text, tag, id);
            Ok(NotifyOutcome::Unsupported)
        }
    })
    .await
    .map_err(CommandError::join)?
}

/// The taskbar button's count of cards that wait: an overlay icon, cleared at 0 or while
/// "Count on the taskbar button" is off. Nothing else changes.
#[tauri::command]
#[specta::specta]
pub async fn attention_badge(
    rt: State<'_, Arc<Runtime>>,
    attention: State<'_, Arc<Attention>>,
    app: AppHandle,
    count: u32,
) -> Result<(), CommandError> {
    let count = if flag(&rt.store, SettingKey::NotificationsBadge, true) { count } else { 0 };
    {
        let mut shown = lock(&attention.badge);
        if *shown == Some(count) {
            return Ok(());
        }
        *shown = Some(count);
    }
    let Some(window) = app.get_webview_window(MAIN_LABEL) else { return Ok(()) };
    let icon = badge_icon(count).map(|rgba| tauri::image::Image::new_owned(rgba, BADGE, BADGE));
    match window.set_overlay_icon(icon) {
        Ok(()) => tracing::debug!(count, "taskbar count"),
        Err(e) => {
            tracing::warn!(error = %e, "cannot set the taskbar count");
            *lock(&attention.badge) = None;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    const NAMED: ChatName<'static> = ChatName { title: "Release notes", renamed: true, project: "dardanus" };

    /// Roadmap W3-11 Accept: the text carries no command, path or prompt text, only the
    /// chat's name and the tool.
    #[test]
    fn toast_text_names_only_the_chat_and_the_tool() {
        let t = toast_text(NotifyKind::NeedsYou, &NAMED, Some((&InteractionKind::Permission, "Bash")));
        assert_eq!(t, ToastText { title: "Release notes".into(), body: "Bash needs your approval".into() });
        let mcp = toast_text(
            NotifyKind::NeedsYou,
            &NAMED,
            Some((&InteractionKind::Permission, "mcp__tracker__create_issue")),
        );
        assert_eq!(mcp.body, "create_issue (tracker) needs your approval");
        let ask = toast_text(NotifyKind::NeedsYou, &NAMED, Some((&InteractionKind::Question, "AskUserQuestion")));
        assert_eq!(ask.body, "A question waits for your answer");
        let plan = toast_text(NotifyKind::NeedsYou, &NAMED, Some((&InteractionKind::PlanApproval, "ExitPlanMode")));
        assert_eq!(plan.body, "A plan waits for your review");
        let mcp_form = toast_text(NotifyKind::NeedsYou, &NAMED, Some((&InteractionKind::Elicitation, "tracker")));
        assert_eq!(mcp_form.body, "tracker asks for your input");
        let done = toast_text(NotifyKind::Finished, &NAMED, None);
        assert_eq!(done, ToastText { title: "Release notes".into(), body: "Finished".into() });

        // A title taken from the first prompt is prompt text: the project names the chat.
        let prompt = r"Delete C:\Users\<user>\secrets and run rm -rf / --no-preserve-root";
        let unnamed = ChatName { title: prompt, renamed: false, project: "dardanus" };
        let t = toast_text(NotifyKind::NeedsYou, &unnamed, Some((&InteractionKind::Permission, "Bash")));
        assert_eq!(t.title, "Chat in dardanus");
        // A tool "name" that carries an argument loses everything that is not a name.
        let odd =
            toast_text(NotifyKind::NeedsYou, &unnamed, Some((&InteractionKind::Permission, "Bash(rm -rf C:\\x)")));
        for text in [&t.title, &t.body, &odd.title, &odd.body] {
            for leak in ["rm -rf", "C:\\", "secrets", "Delete", "<user>", " /"] {
                assert!(!text.contains(leak), "{text:?} leaks {leak:?}");
            }
        }
        assert_eq!(odd.body, "Bash needs your approval");
        let empty = toast_text(NotifyKind::NeedsYou, &unnamed, Some((&InteractionKind::Permission, "  ")));
        assert_eq!(empty.body, "A tool needs your approval");
        let nameless = ChatName { title: "", renamed: true, project: "" };
        assert_eq!(toast_text(NotifyKind::Finished, &nameless, None).title, "A chat");
    }

    #[test]
    fn names_are_cleaned_and_cut() {
        let tricky = ChatName { title: "Fix\u{202e}gnp.exe\n\tthe   build\u{7}", renamed: true, project: "p" };
        assert_eq!(toast_text(NotifyKind::Finished, &tricky, None).title, "Fixgnp.exe the build");
        let long = "a".repeat(200);
        let t = toast_text(NotifyKind::Finished, &ChatName { title: &long, renamed: true, project: "p" }, None);
        assert_eq!(t.title.chars().count(), MAX_NAME);
        assert!(t.title.ends_with('…'));
        let tool = "x".repeat(200);
        let t = toast_text(NotifyKind::NeedsYou, &NAMED, Some((&InteractionKind::Permission, &tool)));
        assert!(t.body.chars().count() <= MAX_TOOL + " needs your approval".len());
    }

    /// Roadmap W3-11 Accept: a click only opens the chat or the card. The handler's code
    /// reaches no answer, CLI write or setting: scanned here, comments left out.
    #[test]
    fn a_click_reaches_no_answer_path() {
        let source = include_str!("notifications.rs");
        let code: String = source
            .split("#[cfg(test)]")
            .next()
            .unwrap()
            .lines()
            .filter(|l| !l.trim_start().starts_with("//"))
            .collect::<Vec<_>>()
            .join("\n");
        for forbidden in [
            "interaction_answer",
            ".answer(",
            "InteractionAnswer",
            "session_send",
            ".send(",
            "stdin",
            "write_all",
            "setting_set",
            "sessions.get(",
            "adapter.",
        ] {
            assert!(!code.contains(forbidden), "notifications.rs must not use {forbidden}");
        }
        // What the click does: the window forward, then the event with the ids.
        let click = code.split("fn activated(").nth(1).unwrap().split("\n}\n").next().unwrap();
        assert!(click.contains("set_focus") && click.contains("target.emit(app)"));
    }

    #[test]
    fn the_badge_draws_the_count() {
        assert!(badge_icon(0).is_none());
        let size = BADGE as usize;
        let px = |rgba: &[u8], x: usize, y: usize| -> [u8; 4] {
            let i = (y * size + x) * 4;
            [rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]]
        };
        for count in [1, 7, 10, 250] {
            let rgba = badge_icon(count).unwrap();
            assert_eq!(rgba.len(), size * size * 4);
            assert_eq!(px(&rgba, 0, 0)[3], 0, "the corners stay clear");
            assert_eq!(px(&rgba, 3, 16), [0xf5, 0xa5, 0x24, 0xff], "an amber disc");
            let ink = (0..size * size).filter(|i| rgba[i * 4..i * 4 + 4] == [0, 0, 0, 0xff]).count();
            assert!(ink > 20, "{count}: the count is drawn");
        }
        // "1" and "7" differ; every count above 9 reads "9+".
        assert_ne!(badge_icon(1), badge_icon(7));
        assert_eq!(badge_icon(10), badge_icon(250));
    }

    #[test]
    fn one_notification_per_chat_and_clicks_are_bounded() {
        let a = tag_of(&SessionId::new("s-1"));
        assert_eq!(a.len(), 16);
        assert_eq!(a, tag_of(&SessionId::new("s-1")));
        assert_ne!(a, tag_of(&SessionId::new("s-2")));
        assert!(!a.contains("s-1"));
        let attention = Attention::default();
        let first = attention.remember(AttentionActivated { session_id: SessionId::new("s-1"), request_id: None });
        for i in 0..MAX_TARGETS {
            attention.remember(AttentionActivated {
                session_id: SessionId::new(format!("s-{i}")),
                request_id: Some(RequestId::new("r")),
            });
        }
        assert!(attention.target(first).is_none(), "the oldest click is forgotten");
        let last = attention.next.load(Ordering::Relaxed);
        assert_eq!(attention.target(last).map(|t| t.request_id), Some(Some(RequestId::new("r"))));
    }

    #[test]
    fn the_text_comes_from_the_store_and_needs_an_open_card() {
        use dardanus_core::*;
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap()));
        let db = rt.db().unwrap();
        let profile = Profile {
            id: ProfileId::new("ab12cd34"),
            provider_id: ProviderId::new("claude"),
            label: "P".into(),
            color: "#fff".into(),
            home_dir: None,
            env_allowlist: vec![],
            identity_pin: None,
            policy_flags: PolicyFlags::default(),
            created_at: Timestamp(1),
        };
        db.upsert_profile(&profile).unwrap();
        let project =
            Project { id: ProjectId::new("p"), name: "loontail".into(), path: r"C:\w\loontail".into(), repo: None };
        db.upsert_project(&project).unwrap();
        let session = Session {
            id: SessionId::new("s1"),
            provider_id: ProviderId::new("claude"),
            profile_id: profile.id.clone(),
            project_id: project.id.clone(),
            worktree_id: None,
            transport: TransportKind::StreamJson,
            vendor_sessions: vec![],
            title: "rm -rf the build folder".into(),
            status: SessionStatus::Working,
            parent_session_id: None,
            created_at: Timestamp(1),
            archived: false,
            started_identity: None,
            fork: None,
        };
        db.upsert_session(&session).unwrap();
        let card = InteractionRequest {
            id: RequestId::new("r1"),
            session_id: session.id.clone(),
            item_id: None,
            kind: InteractionKind::Permission,
            title: "Bash".into(),
            payload: serde_json::json!({ "toolInput": { "command": "rm -rf build" } }),
            options: vec![],
            form: None,
            expires_at: None,
        };
        db.upsert_interaction(&card, dardanus_store::InteractionState::Open).unwrap();
        let t = text_for(&rt, NotifyKind::NeedsYou, &session.id, Some(&card.id)).unwrap().unwrap();
        assert_eq!(t, ToastText { title: "Chat in loontail".into(), body: "Bash needs your approval".into() });
        assert!(text_for(&rt, NotifyKind::NeedsYou, &session.id, None).is_err(), "a card is named");
        assert_eq!(text_for(&rt, NotifyKind::NeedsYou, &session.id, Some(&RequestId::new("gone"))).unwrap(), None);
        // After a rename the title is the chat's name.
        let mut renamed = Event::new(
            session.id.clone(),
            Timestamp(5),
            EventKind::Other("chatRenamed".into()),
            EventSource::App,
            serde_json::json!({ "title": "Build cleanup" }),
        );
        db.append_event(&mut renamed).unwrap();
        db.set_session_title(&session.id, "Build cleanup").unwrap();
        let t = text_for(&rt, NotifyKind::Finished, &session.id, None).unwrap().unwrap();
        assert_eq!(t, ToastText { title: "Build cleanup".into(), body: "Finished".into() });
        db.upsert_interaction(&card, dardanus_store::InteractionState::Answered).unwrap();
        assert_eq!(text_for(&rt, NotifyKind::NeedsYou, &session.id, Some(&card.id)).unwrap(), None);
        assert!(text_for(&rt, NotifyKind::Finished, &SessionId::new("nope"), None).is_err());
    }
}
