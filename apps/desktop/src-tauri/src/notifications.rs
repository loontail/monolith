//! Attention: the system's notifications (Windows' toasts; macOS' through the User Notifications
//! framework, `notifications/macos.rs`)
//! when a chat needs the user or finished while the user is not at the window, and when a limit has
//! reset; the number of chats that wait on the taskbar button's overlay (on macOS the Dock tile's
//! badge).
//!
//! - **When.** For a chat the UI sees that there is something to say (the cards, the agents) and
//!   asks with ids only: [`attention_notify`] takes a kind, a chat and, for a card, its request. A
//!   limit's reset comes from the watch (limits.rs). A notification is shown only with its switch on
//!   (Settings, "Notify when") and only while the main window is not in front. That is decided here
//!   and nowhere else ([`in_front`]): the page's own focus is not the window's (it leaves the page
//!   for a preview's frame or the browser pane, and a page behind another window can hold it).
//! - **What it says** ([`toast_text`], [`limit_text`]), built here from the store, never from text
//!   the UI sends: the chat's name and, for a card, its kind and tool name (the card's title); for a
//!   limit, its own account and, for a model's limit, the model. Nothing of the tool input, a
//!   command, a path or a prompt is read, and no other account is named. A chat's stored title
//!   counts as its name only after a rename: a title taken from the first prompt (its first line, or
//!   the title Claude Code made of it) is prompt text, so such a chat is "Chat in <project>".
//! - **A click** only brings the window forward and emits [`AttentionActivated`] with the chat and
//!   the card (or without a chat: the Inbox); the UI opens them. Nothing here answers a card, writes
//!   to a CLI or changes a setting (no approve from a toast; hard constraints 4 and 11).
//! - **What the UI sees** ([`attention_state`]): how many chats wait, whether something works and
//!   how many files are not saved. It drives the overlay (`badge_icon`, on macOS the Dock's label
//!   `badge_label`; 0, or "A chat needs you" off, clears it), the tray icon (tray.rs) and what a
//!   quit asks about (quit.rs). Windows drops the overlay with the taskbar button, so it is drawn
//!   again when a new button comes (`redraw_overlay`).
//! - **macOS** (`notifications/macos.rs`): only an app bundle shows notifications (a development run is
//!   `Unsupported`); the system asks the user once, at the first notification, whether Monolith may
//!   notify; a click reaches the same [`activated`] through the framework's delegate. Monolith's
//!   notifications leave Notification Center when the app exits.
//! - **AppUserModelID** (Windows). Release builds use the bundle identifier, which the installer's
//!   Start menu shortcut carries. Debug builds use Windows PowerShell's, as Tauri's own
//!   notification plugin does in development: an unpackaged build has no registered id,
//!   and registering one would write the registry. A release build that was not installed shows
//!   nothing, and [`attention_status`] says so. Monolith's notifications leave the Action
//!   Center when the app exits ([`clear_on_exit`]): a click on one then would start the app
//!   behind the id (PowerShell, in a debug build) instead of opening anything.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use monolith_core::{EventKind, InteractionKind, RequestId, SessionId};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, State};
use tauri_specta::Event as _;

use crate::ipc::folders::window_handle;
use crate::limits::LimitReset;
use crate::platform::{self, SettingsPage};
use crate::runtime::{CommandError, CommandErrorKind, Runtime};
use crate::settings::{SettingKey, flag};
use crate::tray;
use crate::window::MAIN_LABEL;

#[cfg(target_os = "macos")]
mod macos;

/// Toasts whose click is still known (older ones open nothing).
const MAX_TARGETS: usize = 64;
/// The longest chat name a toast shows.
const MAX_NAME: usize = 60;
/// The longest tool or server name a toast shows.
const MAX_TOOL: usize = 48;
/// The size of the taskbar overlay icon (Windows scales it to the small-icon size).
#[cfg(any(test, windows))]
const BADGE: u32 = 32;
/// `attentionFill` and `onAttention` (design tokens): the overlay and the tray's dot.
pub(crate) const ATTENTION_FILL: [u8; 3] = [0xf0, 0xb0, 0x3f];
#[cfg(any(test, windows))]
const ON_ATTENTION: [u8; 3] = [0x1c, 0x13, 0x03];
/// Windows PowerShell's AppUserModelID (debug builds; see the module docs).
#[cfg(all(windows, debug_assertions))]
const DEV_AUMID: &str = r"{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe";

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// What a chat's notification is about.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum NotifyKind {
    /// A card opened (a permission, a question, a plan, an elicitation).
    NeedsYou,
    /// A turn ended and no agent is left.
    Finished,
}

impl NotifyKind {
    fn setting(self) -> SettingKey {
        match self {
            NotifyKind::NeedsYou => SettingKey::NotificationsNeedsYou,
            NotifyKind::Finished => SettingKey::NotificationsFinished,
        }
    }

    fn group(self) -> Group {
        match self {
            NotifyKind::NeedsYou => Group::NeedsYou,
            NotifyKind::Finished => Group::Finished,
        }
    }
}

/// The Action Center groups (Monolith's own names: debug builds share PowerShell's id); on macOS
/// the thread a notification is listed in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Group {
    NeedsYou,
    Finished,
    Limit,
    Tray,
}

impl Group {
    #[cfg(any(test, windows))]
    const ALL: [Group; 4] = [Group::NeedsYou, Group::Finished, Group::Limit, Group::Tray];

    fn name(self) -> &'static str {
        match self {
            Group::NeedsYou => "monolith.needsYou",
            Group::Finished => "monolith.finished",
            Group::Limit => "monolith.limit",
            Group::Tray => "monolith.tray",
        }
    }
}

/// What [`attention_notify`] did.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum NotifyOutcome {
    Shown,
    /// The main window is in front: the user is looking.
    Focused,
    /// The kind's switch is off.
    Off,
    /// The card is not open any more.
    NotOpen,
    /// No notifications on this platform, or in this build.
    #[cfg_attr(windows, allow(dead_code))]
    Unsupported,
    /// The system refused it, or they are off there (logged).
    Failed,
}

/// Emitted (event name `attention-activated`) when the user clicks a notification: the UI
/// opens the chat and, with `requestId`, scrolls to the card; without a chat it opens the Inbox.
/// It carries no decision.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct AttentionActivated {
    pub session_id: Option<SessionId>,
    pub request_id: Option<RequestId>,
}

/// What a click does besides bringing the window forward.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Target {
    Open(AttentionActivated),
    /// Nothing (the note about the tray).
    Window,
}

/// What the UI says the user should know of ([`attention_state`]).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct AttentionFacts {
    /// Chats that wait for the user (the Inbox's number).
    pub needs_you: u32,
    /// A turn or an agent runs in some chat.
    pub working: bool,
    /// Files with edits that are not saved.
    pub unsaved: u32,
}

/// Whether the system shows this app's notifications.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum NotificationsState {
    On,
    /// The system's own switch keeps them back: Windows' (or a policy), System Settings' on macOS.
    OffInWindows,
    /// No registered app id: a build that was not installed (on macOS, one that is no app bundle).
    Unsupported,
}

/// Answer of [`attention_status`].
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AttentionStatus {
    pub notifications: NotificationsState,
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

/// The text of a limit's reset: its own account, and the model for a model's limit.
pub(crate) fn limit_text(account: &str, model: Option<&str>) -> ToastText {
    let title = clean(account, MAX_NAME);
    let model = model.map(|m| clean(m, MAX_TOOL)).filter(|m| !m.is_empty());
    ToastText {
        title: if title.is_empty() { "Monolith".to_string() } else { title },
        body: match model {
            Some(model) => format!("The {model} limit has reset"),
            None => "The limit has reset".to_string(),
        },
    }
}

/// The Dock tile's badge for `count` chats (macOS): the count as it is (the Dock fits it, and
/// shortens a long one itself); `None` at 0 (no badge).
#[cfg(any(test, target_os = "macos"))]
pub(crate) fn badge_label(count: u32) -> Option<String> {
    (count > 0).then(|| count.to_string())
}

/// The taskbar overlay for `count` chats: a disc in `attentionFill` with the count in
/// `onAttention` ("9+" above 9), RGBA, [`BADGE`] pixels square; `None` at 0 (no overlay).
#[cfg(any(test, windows))]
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
            rgba[i..i + 3].copy_from_slice(&ATTENTION_FILL);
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
                        rgba[i..i + 3].copy_from_slice(&ON_ATTENTION);
                        rgba[i + 3] = 0xff;
                    }
                }
            }
        }
    }
    Some(rgba)
}

/// The tag that keeps one notification per chat (or account) and kind in the Action Center
/// (Windows takes 64 characters; a hash keeps the id out of it).
fn tag_of(id: &str) -> String {
    let digest = Sha256::digest(id.as_bytes());
    digest.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// The notifications shown in this run whose click is still known, what the UI said last, and the
/// overlay shown.
#[derive(Default)]
pub struct Attention {
    next: AtomicU64,
    targets: Mutex<VecDeque<(u64, Target)>>,
    facts: Mutex<AttentionFacts>,
    /// The overlay on the taskbar now (None: not known; draw it).
    overlay: Mutex<Option<u32>>,
    /// The shown notifications, kept so their click handlers stay registered.
    #[cfg(windows)]
    shown: Mutex<VecDeque<windows::UI::Notifications::ToastNotification>>,
    /// macOS: the notification shown last under an identifier, and what its click opens. A later
    /// one of the same identifier takes the earlier's place in Notification Center, and here.
    #[cfg(any(test, target_os = "macos"))]
    clicks: Mutex<VecDeque<(String, u64)>>,
}

impl Attention {
    fn remember(&self, target: Target) -> u64 {
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let mut targets = lock(&self.targets);
        targets.push_back((id, target));
        while targets.len() > MAX_TARGETS {
            targets.pop_front();
        }
        id
    }

    fn target(&self, id: u64) -> Option<Target> {
        lock(&self.targets).iter().find(|(n, _)| *n == id).map(|(_, t)| t.clone())
    }

    /// The notification `identifier` now opens click `id`.
    #[cfg(any(test, target_os = "macos"))]
    fn note_click(&self, identifier: &str, id: u64) {
        let mut clicks = lock(&self.clicks);
        clicks.retain(|(known, _)| known != identifier);
        clicks.push_back((identifier.to_string(), id));
        while clicks.len() > MAX_TARGETS {
            clicks.pop_front();
        }
    }

    /// What a click on the notification `identifier` opens.
    #[cfg(any(test, target_os = "macos"))]
    fn click_of(&self, identifier: &str) -> Option<u64> {
        lock(&self.clicks).iter().find(|(known, _)| known == identifier).map(|(_, id)| *id)
    }

    /// What the UI said last.
    pub fn facts(&self) -> AttentionFacts {
        *lock(&self.facts)
    }

    /// The page that held the edits is gone.
    fn forget_edits(&self) {
        lock(&self.facts).unsaved = 0;
    }
}

/// The user clicked notification `id`: the window comes forward and the UI opens the chat, the
/// card or the Inbox. This is the only thing a click does.
fn activated(app: &AppHandle, attention: &Attention, id: u64) {
    let Some(target) = attention.target(id) else {
        tracing::debug!(id, "a notification from earlier was clicked; it opens nothing");
        return;
    };
    tray::bring_forward(app);
    if let Target::Open(target) = target
        && let Err(e) = target.emit(app)
    {
        tracing::warn!(error = %e, "cannot send a notification click");
    }
}

/// The user is at the main window: it, or something of it, is in the foreground and on screen. Where
/// the system cannot be asked yet, the toolkit's own flag.
pub(crate) fn in_front(app: &AppHandle) -> bool {
    app.get_webview_window(MAIN_LABEL).is_some_and(|window| {
        platform::in_front(window_handle(&window)).unwrap_or_else(|_| window.is_focused().unwrap_or(false))
    })
}

/// What keeps a chat's notification back; `None`: it is shown.
fn held_back(on: bool, in_front: impl FnOnce() -> bool) -> Option<NotifyOutcome> {
    if !on {
        Some(NotifyOutcome::Off)
    } else if in_front() {
        Some(NotifyOutcome::Focused)
    } else {
        None
    }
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
    // A generated title is made of the first prompt: it names the chat no more than the
    // prompt's first line does.
    let renamed = match db.latest_of_kind(session_id, &EventKind::Other("chatRenamed".into()))? {
        Some((seq, _)) => db
            .events_between(session_id, seq.saturating_sub(1), seq, 1)?
            .first()
            .is_some_and(|e| e.payload["source"] != "generated"),
        None => false,
    };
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

/// Why a notification did not show.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum NotShown {
    /// No notifications on this platform, or in this build (macOS: no app bundle).
    #[cfg_attr(windows, allow(dead_code))]
    Unsupported,
    /// The system refused it, or its notifications are off (logged).
    #[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
    Failed,
}

/// Shows one notification; its click calls [`activated`].
#[cfg(windows)]
fn show(
    app: &AppHandle,
    attention: &Arc<Attention>,
    text: &ToastText,
    tag: &str,
    group: Group,
    target: Target,
) -> Result<(), NotShown> {
    use windows::Data::Xml::Dom::XmlDocument;
    use windows::Foundation::TypedEventHandler;
    use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};
    use windows::core::HSTRING;

    // The template holds no text of ours: the two lines go in as text nodes, never as XML.
    const TEMPLATE: &str = r#"<toast activationType="foreground" launch="monolith"><visual><binding template="ToastGeneric"><text hint-maxLines="1"></text><text></text></binding></visual></toast>"#;
    let id = attention.remember(target);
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
        toast.SetGroup(&HSTRING::from(group.name()))?;
        toast.Activated(&TypedEventHandler::new(move |_, _| {
            activated(&handle, &state, id);
            Ok(())
        }))?;
        ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(aumid(app)))?.Show(&toast)?;
        Ok(toast)
    })();
    match result {
        Ok(toast) => {
            tracing::info!(kind = group.name(), "notification shown");
            let mut shown = lock(&attention.shown);
            shown.push_back(toast);
            while shown.len() > MAX_TARGETS {
                shown.pop_front();
            }
            Ok(())
        }
        Err(e) => {
            tracing::warn!(error = %e, kind = group.name(), "Windows did not show the notification");
            Err(NotShown::Failed)
        }
    }
}

/// Shows one notification; its click calls [`activated`]. Its identifier is its kind and tag, so a
/// later one of the same chat (or account) and kind takes its place, as on Windows.
#[cfg(target_os = "macos")]
fn show(
    app: &AppHandle,
    attention: &Arc<Attention>,
    text: &ToastText,
    tag: &str,
    group: Group,
    target: Target,
) -> Result<(), NotShown> {
    if !macos::is_app() {
        return Err(NotShown::Unsupported);
    }
    let identifier = format!("{}.{tag}", group.name());
    attention.note_click(&identifier, attention.remember(target));
    macos::show(app, attention, text, &identifier, group.name())
}

#[cfg(not(any(windows, target_os = "macos")))]
fn show(
    _app: &AppHandle,
    _attention: &Arc<Attention>,
    _text: &ToastText,
    _tag: &str,
    _group: Group,
    _target: Target,
) -> Result<(), NotShown> {
    Err(NotShown::Unsupported)
}

/// Whether Windows shows this app's notifications.
#[cfg(windows)]
fn notifications_state(app: &AppHandle) -> Result<NotificationsState, CommandError> {
    use windows::UI::Notifications::ToastNotificationManager;
    use windows::core::HSTRING;
    let setting = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(aumid(app)))
        .and_then(|notifier| notifier.Setting());
    state_of(setting).map_err(|e| CommandError::new(CommandErrorKind::Platform, None, e.message()))
}

/// The state of a notifier's setting; an app id nobody registered has none (ERROR_NOT_FOUND).
#[cfg(windows)]
fn state_of(
    setting: windows::core::Result<windows::UI::Notifications::NotificationSetting>,
) -> windows::core::Result<NotificationsState> {
    use windows::UI::Notifications::NotificationSetting;
    use windows::Win32::Foundation::ERROR_NOT_FOUND;
    match setting {
        Ok(NotificationSetting::Enabled) => Ok(NotificationsState::On),
        Ok(_) => Ok(NotificationsState::OffInWindows),
        Err(e) if e.code() == ERROR_NOT_FOUND.to_hresult() => Ok(NotificationsState::Unsupported),
        Err(e) => Err(e),
    }
}

/// Whether macOS shows this app's notifications.
#[cfg(target_os = "macos")]
fn notifications_state(_app: &AppHandle) -> Result<NotificationsState, CommandError> {
    macos::state().map_err(|e| CommandError::new(CommandErrorKind::Platform, None, e))
}

#[cfg(not(any(windows, target_os = "macos")))]
fn notifications_state(_app: &AppHandle) -> Result<NotificationsState, CommandError> {
    Err(CommandError::new(
        CommandErrorKind::Unavailable,
        Some("unsupported"),
        "notifications are not ported to this platform yet",
    ))
}

/// Removes this app's notifications from the Action Center (Notification Center on macOS) at exit.
pub fn clear_on_exit(app: &AppHandle) {
    #[cfg(windows)]
    {
        use windows::UI::Notifications::ToastNotificationManager;
        use windows::core::HSTRING;
        let id = HSTRING::from(aumid(app));
        let result = ToastNotificationManager::History().and_then(|history| {
            for group in Group::ALL {
                history.RemoveGroupWithId(&HSTRING::from(group.name()), &id)?;
            }
            Ok(())
        });
        if let Err(e) = result {
            tracing::debug!(error = %e, "cannot clear the notifications");
        }
    }
    #[cfg(not(windows))]
    let _ = app;
    #[cfg(target_os = "macos")]
    macos::clear();
}

/// A limit of an account has reset (limits.rs; its switch is on). Returns whether the system said
/// it: not while the window is in front, and not while its notifications are off. Then the UI says
/// it. A click opens the chat that met it last, or the Inbox.
pub(crate) fn limit_reset(app: &AppHandle, event: &LimitReset) -> bool {
    if in_front(app) || notifications_state(app) != Ok(NotificationsState::On) {
        return false;
    }
    let attention = Arc::clone(&app.state::<Arc<Attention>>());
    let text = limit_text(&event.label, event.window.as_deref());
    let tag = tag_of(&format!("{}\n{}", event.profile_id, event.window.as_deref().unwrap_or("")));
    let target = Target::Open(AttentionActivated { session_id: event.session_id.clone(), request_id: None });
    show(app, &attention, &text, &tag, Group::Limit, target).is_ok()
}

/// The note of `tray_note`, naming where the icon stands: the tray, or the menu bar on a Mac
/// (`mac`), which has no tray.
pub(crate) fn tray_text(mac: bool) -> ToastText {
    let place = if mac { "the menu bar" } else { "the tray" };
    ToastText { title: "Monolith keeps working".to_string(), body: format!("Open or quit it from {place}.") }
}

/// Says where the app is when its window went to the tray. Returns whether the system showed it:
/// while its notifications are off, nobody saw it.
pub(crate) fn tray_note(app: &AppHandle) -> bool {
    if notifications_state(app) != Ok(NotificationsState::On) {
        return false;
    }
    let attention = Arc::clone(&app.state::<Arc<Attention>>());
    let text = tray_text(cfg!(target_os = "macos"));
    show(app, &attention, &text, &tag_of("tray"), Group::Tray, Target::Window).is_ok()
}

/// A notification that a chat needs the user (`requestId`: its open card) or finished.
/// Shown only with the kind's switch on and while the main window is not in front; the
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
    if let Some(outcome) = held_back(flag(&rt.store, kind.setting()), || in_front(&app)) {
        return Ok(outcome);
    }
    let rt = Arc::clone(&rt);
    let attention = Arc::clone(&attention);
    tauri::async_runtime::spawn_blocking(move || {
        let Some(text) = text_for(&rt, kind, &session_id, request_id.as_ref())? else {
            return Ok(NotifyOutcome::NotOpen);
        };
        let tag = tag_of(session_id.as_str());
        let target = Target::Open(AttentionActivated { session_id: Some(session_id), request_id });
        Ok(match show(&app, &attention, &text, &tag, kind.group(), target) {
            Ok(()) => NotifyOutcome::Shown,
            Err(NotShown::Failed) => NotifyOutcome::Failed,
            Err(NotShown::Unsupported) => NotifyOutcome::Unsupported,
        })
    })
    .await
    .map_err(CommandError::join)?
}

/// What the UI sees: how many chats wait for the user, whether something works, how many files
/// are not saved. It draws the taskbar count and the tray icon, and a quit asks about it.
#[tauri::command]
#[specta::specta]
pub async fn attention_state(
    attention: State<'_, Arc<Attention>>,
    app: AppHandle,
    needs_you: u32,
    working: bool,
    unsaved: u32,
) -> Result<(), CommandError> {
    *lock(&attention.facts) = AttentionFacts { needs_you, working, unsaved };
    draw(&app);
    Ok(())
}

/// The page is gone (window.rs), and the edits it held with it: a quit has nothing to ask about them
/// any more. What else it said stands until the next page speaks.
pub fn page_gone(app: &AppHandle) {
    if let Some(attention) = app.try_state::<Arc<Attention>>() {
        attention.forget_edits();
    }
}

/// Draws what follows the facts and the switches: the taskbar count and the tray icon.
pub fn draw(app: &AppHandle) {
    draw_overlay(app);
    tray::refresh(app);
}

/// A new taskbar button came (the window was shown again, Explorer started again): it has no
/// overlay yet. Windows only: the Dock keeps its tile's badge.
#[cfg(windows)]
pub fn redraw_overlay(app: &AppHandle) {
    let Some(attention) = app.try_state::<Arc<Attention>>() else { return };
    *lock(&attention.overlay) = None;
    draw_overlay(app);
}

/// The number on the taskbar button (the Dock tile on macOS): the chats that wait, none while "A
/// chat needs you" is off.
fn draw_overlay(app: &AppHandle) {
    let (Some(attention), Some(rt)) = (app.try_state::<Arc<Attention>>(), app.try_state::<Arc<Runtime>>()) else {
        return;
    };
    let on = flag(&rt.store, SettingKey::NotificationsNeedsYou);
    let count = if on { attention.facts().needs_you } else { 0 };
    if lock(&attention.overlay).replace(count) == Some(count) {
        return;
    }
    let Some(window) = app.get_webview_window(MAIN_LABEL) else { return };
    #[cfg(windows)]
    let shown =
        window.set_overlay_icon(badge_icon(count).map(|rgba| tauri::image::Image::new_owned(rgba, BADGE, BADGE)));
    // macOS: the Dock tile's own badge says the number (Tauri sets it on the main thread).
    #[cfg(target_os = "macos")]
    let shown = window.set_badge_label(badge_label(count));
    #[cfg(not(any(windows, target_os = "macos")))]
    let shown = window.set_badge_count((count > 0).then_some(i64::from(count)));
    match shown {
        Ok(()) => tracing::debug!(count, "taskbar count"),
        Err(e) => {
            tracing::warn!(error = %e, "cannot set the taskbar count");
            *lock(&attention.overlay) = None;
        }
    }
}

/// Whether the system shows this app's notifications (Settings says why none come).
#[tauri::command]
#[specta::specta]
pub async fn attention_status(app: AppHandle) -> Result<AttentionStatus, CommandError> {
    tauri::async_runtime::spawn_blocking(move || {
        notifications_state(&app).map(|notifications| AttentionStatus { notifications })
    })
    .await
    .map_err(CommandError::join)?
}

/// Opens a page of Windows' Settings app (a fixed address), on the user's click.
#[tauri::command]
#[specta::specta]
pub async fn open_windows_settings(page: SettingsPage) -> Result<(), CommandError> {
    tauri::async_runtime::spawn_blocking(move || platform::open_settings_page(page))
        .await
        .map_err(CommandError::join)?
        .map_err(|e| {
            tracing::warn!(error = %e, "cannot open the system's settings");
            CommandError::new(CommandErrorKind::Platform, None, e.to_string())
        })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    const NAMED: ChatName<'static> = ChatName { title: "Release notes", renamed: true, project: "monolith" };

    /// A Mac has no tray: the note names the menu bar there, the tray elsewhere.
    #[test]
    fn the_tray_note_names_the_menu_bar_on_a_mac() {
        assert_eq!(tray_text(true).body, "Open or quit it from the menu bar.");
        assert_eq!(tray_text(false).body, "Open or quit it from the tray.");
        assert_eq!(tray_text(true).title, tray_text(false).title);
    }

    /// The text carries no command, path or prompt text, only the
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
        let unnamed = ChatName { title: prompt, renamed: false, project: "monolith" };
        let t = toast_text(NotifyKind::NeedsYou, &unnamed, Some((&InteractionKind::Permission, "Bash")));
        assert_eq!(t.title, "Chat in monolith");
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

    /// A click only opens the chat or the card. The handler's code
    /// reaches no answer, CLI write or setting: scanned here, comments left out.
    #[test]
    fn a_click_reaches_no_answer_path() {
        let production = |source: &str| -> String {
            source
                .split("#[cfg(test)]")
                .next()
                .unwrap()
                .lines()
                .filter(|l| !l.trim_start().starts_with("//"))
                .collect::<Vec<_>>()
                .join("\n")
        };
        let code = production(include_str!("notifications.rs"));
        // macOS' delegate: the click opens what was noted, through `activated`, and nothing else.
        let mac = production(include_str!("notifications/macos.rs"));
        let delegate = mac.split("fn did_receive(").nth(1).unwrap().split("\n        }\n").next().unwrap();
        assert!(delegate.contains("super::activated(app, attention, id)"), "{delegate}");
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
            assert!(!mac.contains(forbidden), "notifications/macos.rs must not use {forbidden}");
        }
        // What the click does: the window forward, then the event with the ids.
        let click = code.split("fn activated(").nth(1).unwrap().split("\n}\n").next().unwrap();
        assert!(click.contains("tray::bring_forward(app)") && click.contains("target.emit(app)"));
    }

    /// Hard constraint 5: a limit's notification names its own account and the limit, nothing else.
    #[test]
    fn a_limits_text_is_its_account_and_the_window() {
        let t = limit_text("Claude Work", None);
        assert_eq!(t, ToastText { title: "Claude Work".into(), body: "The limit has reset".into() });
        let t = limit_text("Claude Work", Some("Opus"));
        assert_eq!(t.body, "The Opus limit has reset");
        let t = limit_text("Wo\u{202e}rk\n\tbig ", Some(" \u{200b} "));
        assert_eq!(t, ToastText { title: "Work big".into(), body: "The limit has reset".into() });
        assert_eq!(limit_text(" ", None).title, "Monolith");
        let long = limit_text(&"a".repeat(200), Some(&"b".repeat(200)));
        assert_eq!(long.title.chars().count(), MAX_NAME);
        assert!(long.body.chars().count() <= MAX_TOOL + "The  limit has reset".len());
        for text in [limit_text("Claude Work", None), limit_text("Claude Work", Some("Opus"))] {
            let all = format!("{} {}", text.title, text.body).to_lowercase();
            for offer in ["account", "switch", "continue", "another", "move", "use "] {
                assert!(!all.contains(offer), "{all:?} offers {offer:?}");
            }
        }
    }

    /// One place decides between Windows' notification and none: the switch, then the window.
    #[test]
    fn a_chats_notification_is_held_back_by_its_switch_and_by_the_window_in_front() {
        assert_eq!(held_back(true, || false), None);
        assert_eq!(held_back(true, || true), Some(NotifyOutcome::Focused));
        assert_eq!(held_back(false, || unreachable!()), Some(NotifyOutcome::Off));
    }

    #[test]
    fn a_page_that_is_gone_holds_no_edits() {
        let attention = Attention::default();
        *lock(&attention.facts) = AttentionFacts { needs_you: 2, working: true, unsaved: 3 };
        attention.forget_edits();
        assert_eq!(attention.facts(), AttentionFacts { needs_you: 2, working: true, unsaved: 0 });
    }

    #[test]
    fn every_group_is_cleared_at_exit() {
        let names: Vec<&str> = Group::ALL.iter().map(|g| g.name()).collect();
        assert_eq!(names, ["monolith.needsYou", "monolith.finished", "monolith.limit", "monolith.tray"]);
        for kind in [NotifyKind::NeedsYou, NotifyKind::Finished] {
            assert!(Group::ALL.contains(&kind.group()));
        }
        assert_eq!(NotifyKind::NeedsYou.setting(), SettingKey::NotificationsNeedsYou);
        assert_eq!(NotifyKind::Finished.setting(), SettingKey::NotificationsFinished);
    }

    #[test]
    fn the_events_shape_is_the_documented_one() {
        assert_eq!(AttentionActivated::NAME, "attention-activated");
        let inbox = AttentionActivated { session_id: None, request_id: None };
        assert_eq!(serde_json::to_value(&inbox).unwrap(), serde_json::json!({ "sessionId": null, "requestId": null }));
        let status = AttentionStatus { notifications: NotificationsState::OffInWindows };
        assert_eq!(serde_json::to_value(status).unwrap(), serde_json::json!({ "notifications": "offInWindows" }));
    }

    #[cfg(windows)]
    #[test]
    fn windows_own_switch_and_an_unknown_app_id_are_told_apart() {
        use windows::UI::Notifications::{NotificationSetting, ToastNotificationManager};
        use windows::Win32::Foundation::{E_ACCESSDENIED, ERROR_NOT_FOUND};
        assert_eq!(state_of(Ok(NotificationSetting::Enabled)), Ok(NotificationsState::On));
        for off in [
            NotificationSetting::DisabledForApplication,
            NotificationSetting::DisabledForUser,
            NotificationSetting::DisabledByGroupPolicy,
            NotificationSetting::DisabledByManifest,
        ] {
            assert_eq!(state_of(Ok(off)), Ok(NotificationsState::OffInWindows));
        }
        let unknown = windows::core::Error::from(ERROR_NOT_FOUND);
        assert_eq!(state_of(Err(unknown)), Ok(NotificationsState::Unsupported));
        assert!(state_of(Err(windows::core::Error::from(E_ACCESSDENIED))).is_err());
        // What this Windows really answers for an id nobody registered.
        let id = windows::core::HSTRING::from("dev.monolith.test.not.registered");
        let setting = ToastNotificationManager::CreateToastNotifierWithId(&id).and_then(|n| n.Setting());
        assert_eq!(state_of(setting), Ok(NotificationsState::Unsupported));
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
            assert_eq!(px(&rgba, 3, 16), [0xf0, 0xb0, 0x3f, 0xff], "a disc in attentionFill");
            let ink = (0..size * size).filter(|i| rgba[i * 4..i * 4 + 4] == [0x1c, 0x13, 0x03, 0xff]).count();
            assert!(ink > 20, "{count}: the count is drawn");
        }
        // "1" and "7" differ; every count above 9 reads "9+".
        assert_ne!(badge_icon(1), badge_icon(7));
        assert_eq!(badge_icon(10), badge_icon(250));
    }

    /// macOS: the Dock tile says the count itself; 0 clears it.
    #[test]
    fn the_docks_badge_is_the_count() {
        assert_eq!(badge_label(0), None);
        assert_eq!(badge_label(1).as_deref(), Some("1"));
        assert_eq!(badge_label(12).as_deref(), Some("12"));
        assert_eq!(badge_label(1234).as_deref(), Some("1234"));
    }

    /// macOS: a notification's click opens what the last one of its identifier opens; the oldest are
    /// forgotten.
    #[test]
    fn a_click_on_macos_opens_the_last_notification_of_its_identifier() {
        let attention = Attention::default();
        let open = |session: &str| {
            Target::Open(AttentionActivated { session_id: Some(SessionId::new(session)), request_id: None })
        };
        let first = attention.remember(open("s-1"));
        attention.note_click("monolith.needsYou.aa", first);
        assert_eq!(attention.click_of("monolith.needsYou.aa"), Some(first));
        assert_eq!(attention.click_of("monolith.finished.aa"), None);
        let second = attention.remember(open("s-1"));
        attention.note_click("monolith.needsYou.aa", second);
        assert_eq!(attention.click_of("monolith.needsYou.aa"), Some(second));
        assert_eq!(lock(&attention.clicks).len(), 1, "one per identifier");
        for i in 0..MAX_TARGETS {
            attention.note_click(&format!("monolith.finished.{i}"), second);
        }
        assert_eq!(attention.click_of("monolith.needsYou.aa"), None, "the oldest is forgotten");
        assert_eq!(lock(&attention.clicks).len(), MAX_TARGETS);
    }

    #[test]
    fn one_notification_per_chat_and_clicks_are_bounded() {
        let a = tag_of("s-1");
        assert_eq!(a.len(), 16);
        assert_eq!(a, tag_of("s-1"));
        assert_ne!(a, tag_of("s-2"));
        assert!(!a.contains("s-1"));
        let attention = Attention::default();
        let open = |session: Option<&str>, request: Option<&str>| {
            Target::Open(AttentionActivated {
                session_id: session.map(SessionId::new),
                request_id: request.map(RequestId::new),
            })
        };
        let first = attention.remember(open(Some("s-1"), None));
        for i in 0..MAX_TARGETS {
            attention.remember(open(Some(&format!("s-{i}")), Some("r")));
        }
        assert!(attention.target(first).is_none(), "the oldest click is forgotten");
        let last = attention.next.load(Ordering::Relaxed);
        assert_eq!(attention.target(last), Some(open(Some(&format!("s-{}", MAX_TARGETS - 1)), Some("r"))));
        let inbox = attention.remember(open(None, None));
        assert_eq!(attention.target(inbox), Some(open(None, None)));
        let note = attention.remember(Target::Window);
        assert_eq!(attention.target(note), Some(Target::Window));
    }

    #[test]
    fn the_text_comes_from_the_store_and_needs_an_open_card() {
        use monolith_core::*;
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
            identity_pin: None,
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
            vendor_sessions: vec![],
            title: "rm -rf the build folder".into(),
            status: SessionStatus::Working,
            parent_session_id: None,
            created_at: Timestamp(1),
            archived: false,
            started_identity: None,
            fork: None,
            moves: Vec::new(),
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
        db.upsert_interaction(&card, monolith_store::InteractionState::Open).unwrap();
        let t = text_for(&rt, NotifyKind::NeedsYou, &session.id, Some(&card.id)).unwrap().unwrap();
        assert_eq!(t, ToastText { title: "Chat in loontail".into(), body: "Bash needs your approval".into() });
        assert!(text_for(&rt, NotifyKind::NeedsYou, &session.id, None).is_err(), "a card is named");
        assert_eq!(text_for(&rt, NotifyKind::NeedsYou, &session.id, Some(&RequestId::new("gone"))).unwrap(), None);
        // A title generated from the first prompt is prompt text too.
        let mut generated = Event::new(
            session.id.clone(),
            Timestamp(4),
            EventKind::Other("chatRenamed".into()),
            EventSource::App,
            serde_json::json!({ "title": "Remove the build folder", "source": "generated", "cli": true }),
        );
        db.append_event(&mut generated).unwrap();
        db.set_session_title(&session.id, "Remove the build folder").unwrap();
        let t = text_for(&rt, NotifyKind::Finished, &session.id, None).unwrap().unwrap();
        assert_eq!(t.title, "Chat in loontail");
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
        db.upsert_interaction(&card, monolith_store::InteractionState::Answered).unwrap();
        assert_eq!(text_for(&rt, NotifyKind::NeedsYou, &session.id, Some(&card.id)).unwrap(), None);
        assert!(text_for(&rt, NotifyKind::Finished, &SessionId::new("nope"), None).is_err());
    }
}
