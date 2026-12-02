//! The pane's views: [`PaneView`], one view in the main window's content view, above everything
//! else there (the app's own webview included), at the pane's place, with its holes cut by a mask
//! and left out of its hit testing; in it a [`PageBox`] per tab, which holds the tab's page and the
//! page's inspector when WebKit docks it; and [`PageView`], each tab's WKWebView, which hands the
//! host's chords to it, refuses drops from outside the app and shows a context menu without what
//! leaves the page.
//!
//! A page's inspector is WebKit's own, the page's and never the app's webview's. WebKit docks it in
//! the page's superview, its box, beside the page (the page keeps at least 320 pt where there is
//! room, the inspector at least 500 pt), so it shows, hides and goes with its tab. It docks only
//! where the page is at least 500 pt wide and about 334 pt tall; a narrower pane gets it in a
//! window of its own. Its bar has WebKit's choice of side (right, left, bottom) and of a window of
//! its own; WebKit keeps the choice in the app's defaults. The first is the right
//! ([`dock_inspectors_right`]).

use std::cell::RefCell;
use std::sync::{Arc, Once, Weak};

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool, ProtocolObject, Sel};
use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, sel};
use objc2_app_kit::{
    NSAutoresizingMaskOptions, NSBitmapImageFileType, NSBitmapImageRep, NSDragOperation, NSDraggingInfo, NSEvent,
    NSEventModifierFlags, NSImage, NSMenu, NSMenuItem, NSResponder, NSUserInterfaceItemIdentification, NSView,
    NSWindow, NSWindowOrderingMode,
};
use objc2_core_foundation::CGFloat;
use objc2_core_graphics::{CGMutablePath, CGPath};
use objc2_foundation::{
    NSDictionary, NSError, NSNumber, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString, NSUserDefaults,
};
use objc2_quartz_core::CAShapeLayer;
use objc2_web_kit::{WKSnapshotConfiguration, WKWebView, WKWebViewConfiguration};

use super::geometry::{self, Hole, Placement};
use super::keys::{self, Held};
use super::{Shared, once, ui};
use crate::engine::{EngineError, EngineEvent, EngineResult, PixelHole, PixelRect, TabId};

// ---- The pane ----------------------------------------------------------------------------

#[derive(Default)]
pub struct PaneIvars {
    /// Its holes, in its own points.
    holes: RefCell<Vec<Hole>>,
}

define_class!(
    // SAFETY: NSView may be subclassed; no Drop.
    #[unsafe(super(NSView, NSResponder, objc2_foundation::NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "MonolithBrowserPane"]
    #[ivars = PaneIvars]
    pub struct PaneView;

    impl PaneView {
        /// What the host draws in a hole gets the mouse there, and so does what is under the pane
        /// where no page shows.
        #[unsafe(method_id(hitTest:))]
        fn hit_test(&self, point: NSPoint) -> Option<Retained<NSView>> {
            self.hit(point)
        }
    }

    unsafe impl NSObjectProtocol for PaneView {}
);

impl PaneView {
    fn hit(&self, point: NSPoint) -> Option<Retained<NSView>> {
        // SAFETY: plain getters on the main thread.
        let local = unsafe { self.convertPoint_fromView(point, self.superview().as_deref()) };
        if geometry::in_hole(&self.ivars().holes.borrow(), local.x, local.y) {
            return None;
        }
        // SAFETY: the superclass's own method, with its own arguments.
        let hit: Option<Retained<NSView>> = unsafe { msg_send![super(self), hitTest: point] };
        hit.filter(|v| !std::ptr::eq(&**v, &**self as &NSView))
    }

    fn new(mtm: MainThreadMarker) -> Retained<PaneView> {
        let this = PaneView::alloc(mtm).set_ivars(PaneIvars::default());
        // SAFETY: NSView's designated initializer.
        let view: Retained<PaneView> = unsafe { msg_send![super(this), initWithFrame: NSRect::ZERO] };
        view.setWantsLayer(true);
        view.setHidden(true);
        view
    }
}

/// The pane, made in the main window's content view when there is none. `None` when the host gave
/// no view.
pub fn pane(shared: &Arc<Shared>, mtm: MainThreadMarker) -> Option<Retained<PaneView>> {
    if let Some(pane) = ui(|u| u.pane.clone()) {
        return Some(pane);
    }
    let parent = parent_view(shared.config.parent.0)?;
    let pane = PaneView::new(mtm);
    parent.addSubview_positioned_relativeTo(&pane, NSWindowOrderingMode::Above, None);
    ui(|u| u.pane = Some(pane.clone()));
    // Pages made before the pane was there.
    let boxes: Vec<Retained<PageBox>> = ui(|u| u.tabs.values().map(|t| t.page_box.clone()).collect());
    for page_box in boxes {
        add_box(&pane, &page_box);
    }
    Some(pane)
}

/// The view the pane goes into: the content view of the main window the host names, by its
/// `NSWindow` or by that view itself. `None` for nothing, or anything else.
fn parent_view(handle: isize) -> Option<Retained<NSView>> {
    // SAFETY: the host gives the main window or its content view, which live as long as the app's
    // window; nothing else is a valid handle.
    let object: Retained<AnyObject> = unsafe { Retained::retain(handle as *mut AnyObject) }?;
    if let Some(window) = object.downcast_ref::<NSWindow>() {
        return window.contentView();
    }
    object.downcast::<NSView>().ok()
}

/// Puts a tab's box into the pane, filling it, hidden.
pub fn add_box(pane: &PaneView, page_box: &PageBox) {
    page_box.setFrame(pane.bounds());
    page_box.setAutoresizingMask(
        NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable,
    );
    page_box.setHidden(true);
    pane.addSubview(page_box);
}

/// Puts the pane at `rect` (`None`: hidden) without `holes`, on top of its siblings.
pub fn place(mtm: MainThreadMarker, rect: Option<PixelRect>, holes: &[PixelHole]) {
    let _ = mtm;
    let Some(pane) = ui(|u| u.pane.clone()) else { return };
    // SAFETY: plain view calls on the main thread.
    let parent = unsafe { pane.superview() };
    let (Some(rect), Some(parent)) = (rect, parent) else {
        pane.setHidden(true);
        return;
    };
    let scale = pane.window().map_or(1.0, |w| w.backingScaleFactor());
    let Some(Placement { frame, holes }) =
        geometry::placement(rect, holes, scale, parent.bounds().size.height, parent.isFlipped())
    else {
        pane.setHidden(true);
        return;
    };
    // Whatever was added to the window since stays below the pages.
    let last = parent.subviews().lastObject();
    if last.is_none_or(|v| !std::ptr::eq(&*v, &**pane as &NSView)) {
        // The pane is already a subview: this moves it.
        parent.addSubview_positioned_relativeTo(&pane, NSWindowOrderingMode::Above, None);
    }
    pane.setFrame(NSRect::new(NSPoint::new(frame.x, frame.y), NSSize::new(frame.width, frame.height)));
    cut(&pane, &holes);
    *pane.ivars().holes.borrow_mut() = holes;
}

/// The mask of the pane's layer: the pane without its holes (their union, so that two that overlap
/// stay a hole). No holes: no mask.
fn cut(pane: &PaneView, holes: &[Hole]) {
    let Some(layer) = pane.layer() else { return };
    if holes.is_empty() {
        // SAFETY: plain layer call on the main thread.
        unsafe { layer.setMask(None) };
        return;
    }
    let bounds = pane.bounds();
    let cut_out = CGMutablePath::new();
    for h in holes {
        let r = NSRect::new(NSPoint::new(h.rect.x, h.rect.y), NSSize::new(h.rect.width, h.rect.height));
        let radius = h.radius.min(h.rect.width / 2.0).min(h.rect.height / 2.0).max(0.0) as CGFloat;
        // SAFETY: a valid path, no transform.
        unsafe { CGMutablePath::add_rounded_rect(Some(&cut_out), std::ptr::null(), r, radius, radius) };
    }
    // SAFETY: no transform.
    let whole = unsafe { CGPath::with_rect(bounds, std::ptr::null()) };
    let Some(left) = CGPath::new_copy_by_subtracting_path(Some(&whole), Some(&cut_out), false) else {
        tracing::warn!("browser: the pane's holes could not be cut");
        return;
    };
    let mask = CAShapeLayer::new();
    mask.setFrame(bounds);
    mask.setPath(Some(&left));
    // SAFETY: plain layer call on the main thread.
    unsafe { layer.setMask(Some(&mask)) };
}

/// Shows the active tab's page (with its docked inspector), once something of it has arrived, and
/// hides the others'. The pane shows when it is placed and something is active.
pub fn show_active(_mtm: MainThreadMarker) {
    let (pane, boxes, placed) = ui(|u| {
        let boxes: Vec<(Retained<PageBox>, bool)> =
            u.tabs.iter().map(|(id, t)| (t.page_box.clone(), u.active == Some(*id) && t.info.ready)).collect();
        (u.pane.clone(), boxes, u.rect.is_some() && u.active.is_some())
    });
    for (page_box, shown) in &boxes {
        page_box.setHidden(!shown);
    }
    if let Some(pane) = pane {
        pane.setHidden(!placed);
    }
}

// ---- A page's box ------------------------------------------------------------------------

define_class!(
    // SAFETY: NSView may be subclassed; no Drop.
    #[unsafe(super(NSView, NSResponder, objc2_foundation::NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "MonolithBrowserPageBox"]
    pub struct PageBox;

    impl PageBox {
        /// Only the page and its inspector take the mouse; elsewhere what is under the pane does.
        #[unsafe(method_id(hitTest:))]
        fn hit_test(&self, point: NSPoint) -> Option<Retained<NSView>> {
            // SAFETY: the superclass's own method, with its own arguments.
            let hit: Option<Retained<NSView>> = unsafe { msg_send![super(self), hitTest: point] };
            hit.filter(|v| !std::ptr::eq(&**v, &**self as &NSView))
        }
    }

    unsafe impl NSObjectProtocol for PageBox {}
);

impl PageBox {
    /// A box with `page` in it, filling it: the superview WebKit docks the page's inspector in.
    pub fn new(mtm: MainThreadMarker, page: &PageView) -> Retained<PageBox> {
        let this = PageBox::alloc(mtm).set_ivars(());
        // SAFETY: NSView's designated initializer.
        let page_box: Retained<PageBox> = unsafe { msg_send![super(this), initWithFrame: page.frame()] };
        page.setFrame(page_box.bounds());
        page.setAutoresizingMask(
            NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable,
        );
        page_box.addSubview(page);
        page_box
    }
}

// ---- A page ------------------------------------------------------------------------------

pub struct PageIvars {
    id: TabId,
    shared: Weak<Shared>,
}

define_class!(
    // SAFETY: WKWebView may be subclassed; no Drop.
    #[unsafe(super(WKWebView, NSView, NSResponder, objc2_foundation::NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "MonolithBrowserPage"]
    #[ivars = PageIvars]
    pub struct PageView;

    impl PageView {
        /// Command chords, before the page sees them.
        #[unsafe(method(performKeyEquivalent:))]
        fn perform_key_equivalent(&self, event: &NSEvent) -> Bool {
            if self.hand_over(event) {
                return Bool::YES;
            }
            // SAFETY: the superclass's own method, with its own arguments.
            unsafe { msg_send![super(self), performKeyEquivalent: event] }
        }

        /// Other chords (function keys, Option with a key that types nothing, Control with Tab).
        #[unsafe(method(keyDown:))]
        fn key_down(&self, event: &NSEvent) {
            if !self.hand_over(event) {
                // SAFETY: as above.
                unsafe { msg_send![super(self), keyDown: event] }
            }
        }

        #[unsafe(method(becomeFirstResponder))]
        fn become_first_responder(&self) -> Bool {
            // SAFETY: as above.
            let became: Bool = unsafe { msg_send![super(self), becomeFirstResponder] };
            if became.as_bool() {
                self.emit(|tab| EngineEvent::Focused { tab });
            }
            became
        }

        #[unsafe(method(resignFirstResponder))]
        fn resign_first_responder(&self) -> Bool {
            // SAFETY: as above.
            let resigned: Bool = unsafe { msg_send![super(self), resignFirstResponder] };
            if resigned.as_bool() {
                self.emit(|tab| EngineEvent::Blurred { tab });
            }
            resigned
        }

        /// Tab past the page's last element: WebKit asks the window for the next key view, and the
        /// host moves its focus instead.
        #[unsafe(method_id(nextValidKeyView))]
        fn next_valid_key_view(&self) -> Option<Retained<NSView>> {
            self.focus_leaves(true)
        }

        #[unsafe(method_id(previousValidKeyView))]
        fn previous_valid_key_view(&self) -> Option<Retained<NSView>> {
            self.focus_leaves(false)
        }

        /// A file dragged from outside the app is not opened by the page, nor handed to it.
        #[unsafe(method(draggingEntered:))]
        fn dragging_entered(&self, info: &ProtocolObject<dyn NSDraggingInfo>) -> NSDragOperation {
            if from_outside(info) {
                return NSDragOperation::None;
            }
            // SAFETY: as above.
            unsafe { msg_send![super(self), draggingEntered: info] }
        }

        #[unsafe(method(draggingUpdated:))]
        fn dragging_updated(&self, info: &ProtocolObject<dyn NSDraggingInfo>) -> NSDragOperation {
            if from_outside(info) {
                return NSDragOperation::None;
            }
            // SAFETY: as above.
            unsafe { msg_send![super(self), draggingUpdated: info] }
        }

        #[unsafe(method(performDragOperation:))]
        fn perform_drag_operation(&self, info: &ProtocolObject<dyn NSDraggingInfo>) -> Bool {
            if from_outside(info) {
                return Bool::NO;
            }
            // SAFETY: as above.
            unsafe { msg_send![super(self), performDragOperation: info] }
        }

        /// The context menu without what leaves the page (sharing, searching, services, speech,
        /// looking up, translating), separators where items are left on both sides.
        #[unsafe(method(willOpenMenu:withEvent:))]
        fn will_open_menu(&self, menu: &NSMenu, event: &NSEvent) {
            filter_menu(menu);
            // SAFETY: as above.
            unsafe { msg_send![super(self), willOpenMenu: menu, withEvent: event] }
        }
    }

    unsafe impl NSObjectProtocol for PageView {}
);

impl PageView {
    pub fn new(
        mtm: MainThreadMarker,
        shared: &Arc<Shared>,
        id: TabId,
        config: &WKWebViewConfiguration,
        size: (f64, f64),
    ) -> Retained<PageView> {
        let this = PageView::alloc(mtm).set_ivars(PageIvars { id, shared: Arc::downgrade(shared) });
        let frame = NSRect::new(NSPoint::ZERO, NSSize::new(size.0, size.1));
        // SAFETY: WKWebView's designated initializer, with a configuration no page has yet.
        unsafe { msg_send![super(this), initWithFrame: frame, configuration: config] }
    }

    pub fn id(&self) -> TabId {
        self.ivars().id
    }

    fn emit(&self, event: impl FnOnce(TabId) -> EngineEvent) {
        if let Some(shared) = self.ivars().shared.upgrade() {
            shared.emit(event(self.ivars().id));
        }
    }

    /// The page has the keyboard: the window's first responder is the page itself.
    fn has_keys(&self) -> bool {
        let Some(responder) = self.window().and_then(|w| w.firstResponder()) else { return false };
        std::ptr::eq(&*responder, &**self as &NSView as &NSResponder)
    }

    /// Hands a chord of the host's to it: `true` when it was one.
    fn hand_over(&self, event: &NSEvent) -> bool {
        if !self.has_keys() {
            return false;
        }
        let flags = event.modifierFlags();
        let held = Held {
            command: flags.contains(NSEventModifierFlags::Command),
            control: flags.contains(NSEventModifierFlags::Control),
            option: flags.contains(NSEventModifierFlags::Option),
            shift: flags.contains(NSEventModifierFlags::Shift),
        };
        let Some(chord) = keys::chord_of(event.keyCode(), held) else { return false };
        let Some(shared) = self.ivars().shared.upgrade() else { return false };
        if !shared.config.chords.contains(&chord) {
            return false;
        }
        shared.emit(EngineEvent::Accelerator { tab: self.ivars().id, chord });
        true
    }

    fn focus_leaves(&self, forward: bool) -> Option<Retained<NSView>> {
        if self.has_keys() {
            self.emit(|tab| EngineEvent::FocusLeaves { tab, forward });
        }
        None
    }
}

/// A drag whose source is not in this app.
fn from_outside(info: &ProtocolObject<dyn NSDraggingInfo>) -> bool {
    info.draggingSource().is_none()
}

/// The settings every page gets before anything loads.
pub fn configure_page(view: &PageView) {
    // SAFETY: plain setters on the main thread.
    unsafe {
        // The page's own inspector, from its menu's Inspect Element, More, F12 or ⌥⌘I; never the
        // app's webview's.
        view.setInspectable(true);
        // Swipes and Force Touch previews would navigate or load outside the delegate.
        view.setAllowsBackForwardNavigationGestures(false);
        view.setAllowsLinkPreview(false);
        view.setAllowsMagnification(false);
    }
}

// ---- The inspector -----------------------------------------------------------------------

/// Where WebKit keeps the place of a page's inspector: its inspector pages' group's preferences in
/// the app's defaults (the group, WebKit's key prefix, then the preference).
const INSPECTOR_DEFAULTS: &str = "__WebInspectorPageGroupLevel1__.WebKit2";
/// WebKit's sides: bottom 0, right 1, left 2.
const DOCK_RIGHT: u32 = 1;
/// The width it starts with: its least, so a pane beside a chat keeps most of its page.
const DOCKED_WIDTH: u32 = 500;

/// The keys and the values [`dock_inspectors_right`] registers.
pub fn inspector_defaults() -> [(String, u32); 2] {
    [
        (format!("{INSPECTOR_DEFAULTS}InspectorAttachmentSide"), DOCK_RIGHT),
        (format!("{INSPECTOR_DEFAULTS}InspectorAttachedWidth"), DOCKED_WIDTH),
    ]
}

/// The inspector docks on the right of its page, until the user chooses another side or a window of
/// its own in its bar: registered defaults are what WebKit reads where the user chose nothing, and
/// are never stored.
pub fn dock_inspectors_right() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let entries = inspector_defaults();
        let keys: Vec<Retained<NSString>> = entries.iter().map(|(k, _)| NSString::from_str(k)).collect();
        let values: Vec<Retained<NSNumber>> = entries.iter().map(|(_, v)| NSNumber::new_u32(*v)).collect();
        let keys: Vec<&NSString> = keys.iter().map(|k| &**k).collect();
        let values: Vec<&AnyObject> = values.iter().map(|v| -> &AnyObject { v }).collect();
        let defaults = NSDictionary::from_slices(&keys, &values);
        // SAFETY: a dictionary of strings to numbers, as the defaults take it.
        unsafe { NSUserDefaults::standardUserDefaults().registerDefaults(&defaults) };
    });
}

/// The page's inspector (WebKit's `_WKInspector`), where this WebKit has one.
fn inspector_of(view: &PageView) -> Option<Retained<AnyObject>> {
    if !view.respondsToSelector(sel!(_inspector)) {
        return None;
    }
    // SAFETY: WebKit's own method, which the page answers to: the page's inspector.
    unsafe { msg_send![view, _inspector] }
}

fn answers(object: &AnyObject, selector: Sel) -> bool {
    // SAFETY: NSObject's own question.
    unsafe { msg_send![object, respondsToSelector: selector] }
}

/// Opens the page's inspector where WebKit puts it (see the module's text), or brings it forward.
pub fn show_inspector(view: &PageView) -> EngineResult<()> {
    let inspector = inspector_of(view).filter(|i| answers(i, sel!(show))).ok_or(EngineError::Unsupported)?;
    // SAFETY: the inspector's own method, which it answers to.
    unsafe {
        let () = msg_send![&*inspector, show];
    }
    Ok(())
}

/// Closes the page's inspector, wherever it is (the page closes).
pub fn close_inspector(view: &PageView) {
    let Some(inspector) = inspector_of(view) else { return };
    if !answers(&inspector, sel!(isVisible)) || !answers(&inspector, sel!(close)) {
        return;
    }
    // SAFETY: the inspector's own methods, which it answers to.
    unsafe {
        let visible: bool = msg_send![&*inspector, isVisible];
        if visible {
            let () = msg_send![&*inspector, close];
        }
    }
}

// ---- The context menu --------------------------------------------------------------------

/// WebKit's items a page may offer, by their identifiers.
pub const KEPT_ITEMS: [&str; 10] = [
    "WKMenuItemIdentifierGoBack",
    "WKMenuItemIdentifierGoForward",
    "WKMenuItemIdentifierReload",
    "WKMenuItemIdentifierCopy",
    "WKMenuItemIdentifierPaste",
    "WKMenuItemIdentifierCopyLink",
    "WKMenuItemIdentifierCopyImage",
    "WKMenuItemIdentifierOpenLinkInNewWindow",
    "WKMenuItemIdentifierInspectElement",
    "WKMenuItemIdentifierSpellingMenu",
];

/// The editing items of a text field, by their actions.
pub const KEPT_ACTIONS: [&str; 9] =
    ["cut:", "copy:", "paste:", "pasteAsPlainText:", "pasteAsRichText:", "selectAll:", "undo:", "redo:", "delete:"];

/// What an item of the menu is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Item {
    Kept,
    Removed,
    Separator,
}

pub fn item(identifier: Option<&str>, action: Option<&str>, separator: bool) -> Item {
    if separator {
        Item::Separator
    } else if identifier.is_some_and(|i| KEPT_ITEMS.contains(&i)) || action.is_some_and(|a| KEPT_ACTIONS.contains(&a)) {
        Item::Kept
    } else {
        Item::Removed
    }
}

/// Which items are left, in their order: those that are kept, and one separator between two of them
/// where there was one.
pub fn left(items: &[Item]) -> Vec<bool> {
    let mut out = vec![false; items.len()];
    let mut separator = None;
    let mut any = false;
    for (i, item) in items.iter().enumerate() {
        match item {
            Item::Removed => {}
            Item::Separator => separator = separator.or(any.then_some(i)),
            Item::Kept => {
                if let Some(at) = separator.take() {
                    out[at] = true;
                }
                out[i] = true;
                any = true;
            }
        }
    }
    out
}

fn filter_menu(menu: &NSMenu) {
    let items: Vec<Retained<NSMenuItem>> = menu.itemArray().iter().collect();
    let kinds: Vec<Item> = items
        .iter()
        .map(|it| {
            let identifier = it.identifier().map(|i| i.to_string());
            let action = it.action().map(|s: Sel| s.name().to_string_lossy().into_owned());
            // The spelling menu is kept as WebKit makes it; any other submenu goes.
            let kind = item(identifier.as_deref(), action.as_deref(), it.isSeparatorItem());
            if kind == Item::Kept
                && it.hasSubmenu()
                && identifier.as_deref() != Some("WKMenuItemIdentifierSpellingMenu")
            {
                Item::Removed
            } else {
                kind
            }
        })
        .collect();
    let keep = left(&kinds);
    for (i, kept) in keep.iter().enumerate().rev() {
        if !kept {
            menu.removeItemAtIndex(i as isize);
        }
    }
}

// ---- A picture ---------------------------------------------------------------------------

/// A PNG of the page as it is shown, to `done` on the main thread.
pub fn capture(mtm: MainThreadMarker, view: &PageView, done: impl FnOnce(EngineResult<Vec<u8>>) + 'static) {
    let done = once(done);
    let block = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
        // SAFETY: WebKit hands a valid image or a valid error.
        let png = match unsafe { image.as_ref() } {
            Some(image) => png_of(image),
            None => {
                let text = if error.is_null() {
                    "no picture".to_string()
                } else {
                    // SAFETY: as above.
                    unsafe { &*error }.localizedDescription().to_string()
                };
                Err(EngineError::Os(text))
            }
        };
        done(png);
    });
    // SAFETY: a configuration and a block that outlive the call, on the main thread.
    unsafe {
        let config = WKSnapshotConfiguration::new(mtm);
        view.takeSnapshotWithConfiguration_completionHandler(Some(&config), &block);
    }
}

fn png_of(image: &NSImage) -> EngineResult<Vec<u8>> {
    let fail = || EngineError::Os("the picture cannot be encoded".into());
    let tiff = image.TIFFRepresentation().ok_or_else(fail)?;
    let rep = NSBitmapImageRep::imageRepWithData(&tiff).ok_or_else(fail)?;
    // SAFETY: no properties.
    let png = unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) };
    Ok(png.ok_or_else(fail)?.to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_inspector_starts_on_the_right_at_its_least_width() {
        // WebKit's names: the group of a page's inspector, its key prefix, the preference.
        assert_eq!(
            inspector_defaults(),
            [
                ("__WebInspectorPageGroupLevel1__.WebKit2InspectorAttachmentSide".to_string(), 1),
                ("__WebInspectorPageGroupLevel1__.WebKit2InspectorAttachedWidth".to_string(), 500),
            ]
        );
    }

    #[test]
    fn the_menu_keeps_what_stays_in_the_page() {
        use Item::{Kept as K, Removed as R, Separator as S};
        let of = |id: &str| item(Some(id), None, false);
        assert_eq!(of("WKMenuItemIdentifierCopy"), K);
        assert_eq!(of("WKMenuItemIdentifierShareMenu"), R);
        assert_eq!(of("WKMenuItemIdentifierSearchWeb"), R);
        assert_eq!(of("WKMenuItemIdentifierLookUp"), R);
        assert_eq!(of("WKMenuItemIdentifierTranslate"), R);
        assert_eq!(of("WKMenuItemIdentifierDownloadLinkedFile"), R);
        assert_eq!(item(None, Some("cut:"), false), K, "a text field's own");
        assert_eq!(item(None, Some("_lookUpDefinition:"), false), R);
        assert_eq!(item(None, None, false), R, "an item nobody named goes");
        assert_eq!(item(Some("WKMenuItemIdentifierCopy"), None, true), S);
        // Separators only between kept items, one where there were several.
        assert_eq!(left(&[S, K, S, S, R, K, S, R]), [false, true, true, false, false, true, false, false]);
        assert_eq!(left(&[R, S, R]), [false, false, false]);
    }
}
