//! The context menu of a page: the engine's own, without everything that leaves the page (saving,
//! printing, sharing, searching, sending, extensions, windows of its own), and with "Open link in new
//! tab", which goes through the policy like every new tab. A runtime that cannot be asked about it
//! shows no menu.

use url::Url;
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::{ContextMenuRequestedEventHandler, CustomItemSelectedEventHandler};
use windows::core::Interface;

use super::com::{flag, text, wide};
use super::tab::Ctx;
use super::{TabRequest, create_tab, ui};
use crate::engine::{Refused, TabContent};
use crate::policy::RequestKind;

/// The engine's items a page may offer, by their names as it gives them (runtime 158).
pub const KEPT: [&str; 15] = [
    "back",
    "forward",
    "reload",
    "undo",
    "redo",
    "cut",
    "copy",
    "paste",
    "pasteAndMatchStyle",
    "selectAll",
    "spellcheck",
    "copyLinkLocation",
    "copyImage",
    "copyImageLocation",
    "inspectElement",
];

const OPEN_LINK: &str = "Open link in new tab";

/// What an item of the menu is, for [`left`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Item {
    Kept,
    Removed,
    Separator,
}

fn item(name: &str, kind: COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND) -> Item {
    if kind == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR {
        Item::Separator
    } else if KEPT.contains(&name) && kind != COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SUBMENU {
        Item::Kept
    } else {
        Item::Removed
    }
}

/// Which items are left, in their order: those that are kept, and one separator between two of them
/// where there was one.
fn left(items: &[Item]) -> Vec<bool> {
    let mut out = vec![false; items.len()];
    let mut separator = None;
    let mut any = false;
    for (i, item) in items.iter().enumerate() {
        match item {
            Item::Removed => {}
            Item::Separator => separator = separator.or(Some(i).filter(|_| any)),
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

/// Turns the menu on, once what it shows is decided here.
pub fn arm(c: &Ctx, env: &ICoreWebView2Environment, core: &ICoreWebView2) -> windows::core::Result<()> {
    let Ok(core11) = core.cast::<ICoreWebView2_11>() else {
        tracing::info!("browser: pages have no context menu; the engine's runtime is too old");
        return Ok(());
    };
    let mut token = 0i64;
    let (c, env) = (c.clone(), env.clone());
    // SAFETY: registers a handler on the UI thread; it reads and answers its event's arguments.
    unsafe {
        let h = ContextMenuRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            // No menu rather than one that was not looked through.
            match filter(&c, &env, &a) {
                Ok(true) => Ok(()),
                Ok(false) => a.SetHandled(true),
                Err(e) => {
                    tracing::warn!(tab = c.id.0, error = %e, "browser: a context menu could not be filtered");
                    a.SetHandled(true)
                }
            }
        }));
        core11.add_ContextMenuRequested(&h, &mut token)?;
        core.Settings()?.SetAreDefaultContextMenusEnabled(true)
    }
}

/// `false`: nothing is left to show.
fn filter(
    c: &Ctx,
    env: &ICoreWebView2Environment,
    a: &ICoreWebView2ContextMenuRequestedEventArgs,
) -> windows::core::Result<bool> {
    // SAFETY: reads and changes the event's arguments on the UI thread.
    unsafe {
        let menu = a.MenuItems()?;
        let mut count = 0u32;
        menu.Count(&mut count)?;
        let mut items = Vec::new();
        for i in 0..count {
            let entry = menu.GetValueAtIndex(i)?;
            let mut kind = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND::default();
            entry.Kind(&mut kind)?;
            items.push(item(&text(|p| entry.Name(p)), kind));
        }
        let mut rest = left(&items);
        for i in (0..count).rev() {
            if !rest.pop().unwrap_or(false) {
                menu.RemoveValueAtIndex(i)?;
            }
        }
        let target = a.ContextMenuTarget()?;
        if flag(|b| target.HasLinkUri(b))
            && let Some(url) = link(c, &text(|p| target.LinkUri(p)))
        {
            menu.InsertValueAtIndex(0, &open_link(c, env, url)?)?;
        }
        menu.Count(&mut count)?;
        Ok(count > 0)
    }
}

/// The address of a link a new tab may open. A local page's links stay in it, or are handed to the
/// host when they are followed.
fn link(c: &Ctx, uri: &str) -> Option<Url> {
    let url = Url::parse(uri).ok().filter(|u| matches!(u.scheme(), "http" | "https"))?;
    (c.local.is_none() && c.check(uri, RequestKind::Page).is_ok()).then_some(url)
}

/// "Open link in new tab": a tab of the same identity, as a window the user opens from the page.
fn open_link(c: &Ctx, env: &ICoreWebView2Environment, url: Url) -> windows::core::Result<ICoreWebView2ContextMenuItem> {
    let env: ICoreWebView2Environment9 = env.cast()?;
    let c = c.clone();
    let mut token = 0i64;
    // SAFETY: COM calls on the UI thread; the handler outlives its call.
    unsafe {
        let entry = env.CreateContextMenuItem(&wide(OPEN_LINK), None, COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_COMMAND)?;
        let h = CustomItemSelectedEventHandler::create(Box::new(move |_, _| {
            open(&c, &url);
            Ok(())
        }));
        entry.add_CustomItemSelected(&h, &mut token)?;
        Ok(entry)
    }
}

fn open(c: &Ctx, url: &Url) {
    let Some(shared) = c.shared.upgrade() else { return };
    let opener = ui(|u| u.tabs.get(&c.id).map(|t| (t.info.identity.clone(), t.choices)));
    let Some((identity, choices)) = opener else { return };
    let request = TabRequest { identity, content: Some(TabContent::Page(url.clone())), opener: Some(c.id), choices };
    let (ctx, uri) = (c.clone(), url.to_string());
    create_tab(
        &shared,
        None,
        request,
        Box::new(move |result| {
            if let Err(e) = result {
                tracing::info!(tab = ctx.id.0, code = e.code(), "browser: a link could not open in a new tab");
                ctx.refused(Refused::NewWindow, None, &uri);
            }
        }),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What a page may offer, word for word (browser.md 2.15): everything else the engine has, or
    /// gets with its next version, is removed.
    #[test]
    fn the_list_of_what_is_kept() {
        assert_eq!(
            KEPT.join(" "),
            "back forward reload undo redo cut copy paste pasteAndMatchStyle selectAll spellcheck \
             copyLinkLocation copyImage copyImageLocation inspectElement"
        );
        let command = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_COMMAND;
        for never in [
            "saveAs",
            "saveLinkAs",
            "saveImageAs",
            "saveMediaAs",
            "print",
            "share",
            "translate",
            "webSearch",
            "searchWebFor",
            "cast",
            "webCapture",
            "readAloud",
            "viewPageSource",
            "openLinkInNewWindow",
            "createQrCode",
            "emoji",
            "extension",
            "other",
            "",
        ] {
            assert_eq!(item(never, command), Item::Removed, "{never}");
        }
        assert_eq!(item("copy", command), Item::Kept);
        assert_eq!(item("copy", COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SUBMENU), Item::Removed);
        assert_eq!(item("copy", COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR), Item::Separator);
    }

    #[test]
    fn separators_stand_between_what_is_left() {
        use Item::{Kept as K, Removed as R, Separator as S};
        let of =
            |items: &[Item]| -> String { left(items).into_iter().map(|kept| if kept { 'x' } else { '.' }).collect() };
        for (items, kept) in [
            (&[K, S, K][..], "xxx"),
            (&[S, K, S][..], ".x."),
            (&[K, S, R, S, K][..], "xx..x"),
            (&[R, S, K, K, S, S, K, S, R][..], "..xxx.x.."),
            (&[R, S, R][..], "..."),
            (&[][..], ""),
        ] {
            assert_eq!(of(items), kept, "{items:?}");
        }
    }
}
