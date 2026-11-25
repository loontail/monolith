//! Find in page: the engine's own search. Nothing is put into the page, and no window of the
//! engine's shows. A runtime without it refuses the search, never the tab.

use std::sync::Arc;

use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2_28, ICoreWebView2Environment15, ICoreWebView2Find, ICoreWebView2FindOptions,
};
use webview2_com::{
    FindActiveMatchIndexChangedEventHandler, FindMatchCountChangedEventHandler, FindStartCompletedHandler,
};
use windows::core::Interface;

use super::com::{self, wide};
use super::{Shared, core_of, ui};
use crate::engine::{EngineError, EngineEvent, EngineResult, FindRequest, MAX_FIND, TabId};

/// A tab's search.
pub struct Finder {
    find: ICoreWebView2Find,
    /// What is looked for; empty: nothing.
    term: String,
    /// What was last said of it.
    said: (u32, u32),
}

pub fn request(shared: &Arc<Shared>, id: TabId, request: FindRequest) -> EngineResult<()> {
    match request {
        FindRequest::Start { text } => start(shared, id, &term_of(&text)),
        FindRequest::Next => step(shared, id, true),
        FindRequest::Previous => step(shared, id, false),
        FindRequest::Stop => {
            core_of(id)?;
            stop(shared, id);
            Ok(())
        }
    }
}

/// The document was left: its search ends with it.
pub fn left(shared: &Arc<Shared>, id: TabId) {
    stop(shared, id);
}

/// The text as it is looked for.
fn term_of(text: &str) -> String {
    text.chars().filter(|c| !c.is_control()).take(MAX_FIND).collect()
}

fn start(shared: &Arc<Shared>, id: TabId, term: &str) -> EngineResult<()> {
    if term.is_empty() {
        core_of(id)?;
        stop(shared, id);
        return Ok(());
    }
    let find = finder(shared, id)?;
    let known = ui(|u| {
        let finder = u.tabs.get_mut(&id)?.find.as_mut()?;
        // The same again is told apart by what is said of it, not by the engine: it goes on.
        (finder.term == term).then_some(finder.said)
    });
    if let Some((active, count)) = known {
        shared.emit(EngineEvent::Find { tab: id, active, count });
        return Ok(());
    }
    let options = options(id, term)?;
    ui(|u| {
        if let Some(finder) = u.tabs.get_mut(&id).and_then(|t| t.find.as_mut()) {
            finder.term = term.to_string();
        }
    });
    let handler = {
        let shared = Arc::downgrade(shared);
        FindStartCompletedHandler::create(Box::new(move |hr| {
            if let Some(shared) = shared.upgrade() {
                match hr {
                    Ok(()) => report(&shared, id, true),
                    // Another text was asked for meanwhile, or the page is gone.
                    Err(e) => tracing::debug!(tab = id.0, error = %e, "browser: a search was cut off"),
                }
            }
            Ok(())
        }))
    };
    // SAFETY: COM calls on the UI thread; the options and the handler outlive the call.
    let started = unsafe { find.Start(&options, &handler) };
    started.map_err(|e| {
        stop(shared, id);
        com::os(&e)
    })
}

fn step(shared: &Arc<Shared>, id: TabId, forward: bool) -> EngineResult<()> {
    core_of(id)?;
    let find = ui(|u| {
        let finder = u.tabs.get(&id)?.find.as_ref()?;
        (!finder.term.is_empty()).then(|| finder.find.clone())
    });
    // Nothing is looked for: there is no next one.
    let Some(find) = find else { return Ok(()) };
    // SAFETY: COM calls on the UI thread.
    unsafe { if forward { find.FindNext() } else { find.FindPrevious() } }.map_err(|e| com::os(&e))?;
    report(shared, id, false);
    Ok(())
}

/// Nothing is looked for any more, and nothing is marked.
fn stop(shared: &Arc<Shared>, id: TabId) {
    let find = ui(|u| {
        let finder = u.tabs.get_mut(&id)?.find.as_mut()?;
        if finder.term.is_empty() {
            return None;
        }
        finder.term.clear();
        Some(finder.find.clone())
    });
    let Some(find) = find else { return };
    // SAFETY: COM call on the UI thread.
    if let Err(e) = unsafe { find.Stop() } {
        tracing::debug!(tab = id.0, error = %e, "browser: a search could not be ended");
    }
    report(shared, id, true);
}

/// The tab's search, made when it is first asked for.
fn finder(shared: &Arc<Shared>, id: TabId) -> EngineResult<ICoreWebView2Find> {
    let core = core_of(id)?;
    if let Some(find) = ui(|u| u.tabs.get(&id)?.find.as_ref().map(|f| f.find.clone())) {
        return Ok(find);
    }
    let core: ICoreWebView2_28 = core.cast().map_err(|_| EngineError::Unsupported)?;
    let watch = |find: &ICoreWebView2Find| -> windows::core::Result<()> {
        let mut token = 0i64;
        let (counted, moved) = (Arc::downgrade(shared), Arc::downgrade(shared));
        // SAFETY: registers handlers on the UI thread; they live as long as the search.
        unsafe {
            let h = FindMatchCountChangedEventHandler::create(Box::new(move |_, _| {
                if let Some(shared) = counted.upgrade() {
                    report(&shared, id, false);
                }
                Ok(())
            }));
            find.add_MatchCountChanged(&h, &mut token)?;
            let h = FindActiveMatchIndexChangedEventHandler::create(Box::new(move |_, _| {
                if let Some(shared) = moved.upgrade() {
                    report(&shared, id, false);
                }
                Ok(())
            }));
            find.add_ActiveMatchIndexChanged(&h, &mut token)
        }
    };
    // SAFETY: COM call on the UI thread.
    let find = unsafe { core.Find() }.map_err(|e| com::os(&e))?;
    watch(&find).map_err(|e| com::os(&e))?;
    ui(|u| {
        let tab = u.tabs.get_mut(&id).ok_or(EngineError::NoTab)?;
        tab.find = Some(Finder { find: find.clone(), term: String::new(), said: (0, 0) });
        Ok(find)
    })
}

/// Without regard to case, inside words too, every match marked, and without the engine's dialog.
fn options(id: TabId, term: &str) -> EngineResult<ICoreWebView2FindOptions> {
    let env = ui(|u| u.slots.get(&u.tabs.get(&id)?.info.identity)?.env.clone()).ok_or(EngineError::NoTab)?;
    let env: ICoreWebView2Environment15 = env.cast().map_err(|_| EngineError::Unsupported)?;
    let make = || -> windows::core::Result<ICoreWebView2FindOptions> {
        // SAFETY: COM calls on the UI thread.
        unsafe {
            let options = env.CreateFindOptions()?;
            options.SetFindTerm(&wide(term))?;
            options.SetIsCaseSensitive(false)?;
            options.SetShouldMatchWord(false)?;
            options.SetShouldHighlightAllMatches(true)?;
            options.SetSuppressDefaultFindDialog(true)?;
            Ok(options)
        }
    };
    make().map_err(|e| com::os(&e))
}

/// Says what the search has found, when it is news (`always`: in any case).
fn report(shared: &Arc<Shared>, id: TabId, always: bool) {
    let state = ui(|u| {
        let finder = u.tabs.get(&id)?.find.as_ref()?;
        Some((finder.find.clone(), finder.term.is_empty()))
    });
    let Some((find, idle)) = state else { return };
    let (mut active, mut count) = (0i32, 0i32);
    if !idle {
        // SAFETY: reads out-parameters on the UI thread.
        unsafe {
            let _ = find.MatchCount(&mut count);
            let _ = find.ActiveMatchIndex(&mut active);
        }
    }
    // No match is marked: -1.
    let count = u32::try_from(count).unwrap_or(0);
    let now = (u32::try_from(active).unwrap_or(0).min(count), count);
    let news = ui(|u| {
        let finder = u.tabs.get_mut(&id)?.find.as_mut()?;
        Some(std::mem::replace(&mut finder.said, now) != now)
    });
    if news.is_some_and(|news| news || always) {
        shared.emit(EngineEvent::Find { tab: id, active: now.0, count: now.1 });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_term_is_plain_and_short() {
        assert_eq!(term_of("a\r\nb\u{7}\tc"), "abc");
        assert_eq!(term_of(" two words "), " two words ", "spaces are looked for");
        assert_eq!(term_of(&"\u{44f}".repeat(300)).chars().count(), MAX_FIND);
        assert_eq!(term_of("\u{0}\u{1b}"), "");
    }
}
