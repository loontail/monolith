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
    /// What the host asked for, as it asked: every report names it.
    asked: String,
    /// Searches begun so far: only the last one's completion counts.
    starts: u64,
    /// The last search has not begun yet: what the engine says now is of the text before.
    starting: bool,
    /// What was last said of it.
    said: (u32, u32),
}

pub fn request(shared: &Arc<Shared>, id: TabId, request: FindRequest) -> EngineResult<()> {
    match request {
        FindRequest::Start { text } => start(shared, id, &text),
        FindRequest::Next => step(shared, id, true),
        FindRequest::Previous => step(shared, id, false),
        FindRequest::Stop => {
            core_of(id)?;
            stop(shared, id);
            Ok(())
        }
    }
}

/// The text as it is looked for.
fn term_of(text: &str) -> String {
    text.chars().filter(|c| !c.is_control()).take(MAX_FIND).collect()
}

fn start(shared: &Arc<Shared>, id: TabId, text: &str) -> EngineResult<()> {
    let term = term_of(text);
    if term.is_empty() {
        core_of(id)?;
        stop(shared, id);
        return Ok(());
    }
    let find = finder(shared, id)?;
    // The same again goes on: it is told apart by what is said of it, not by the engine.
    let same = ui(|u| {
        let finder = u.tabs.get_mut(&id)?.find.as_mut()?;
        (finder.term == term).then(|| {
            finder.asked = text.to_string();
            // One that has not begun yet says what it found when it has.
            (!finder.starting).then_some(finder.said)
        })
    });
    if let Some(said) = same {
        if let Some((active, count)) = said {
            shared.emit(EngineEvent::Find { tab: id, text: text.to_string(), active, count });
        }
        return Ok(());
    }
    let options = options(id, &term)?;
    let begun = ui(|u| {
        let finder = u.tabs.get_mut(&id)?.find.as_mut()?;
        finder.term.clone_from(&term);
        finder.asked = text.to_string();
        finder.starts += 1;
        finder.starting = true;
        Some(finder.starts)
    })
    .ok_or(EngineError::NoTab)?;
    let handler = {
        let shared = Arc::downgrade(shared);
        FindStartCompletedHandler::create(Box::new(move |hr| {
            if let Err(e) = &hr {
                // Another text was asked for meanwhile, or the page is gone.
                tracing::debug!(tab = id.0, error = %e, "browser: a search was cut off");
            }
            if let Some(shared) = shared.upgrade() {
                let last = ui(|u| {
                    let finder = u.tabs.get_mut(&id)?.find.as_mut()?;
                    let last = finder.starts == begun && finder.starting;
                    finder.starting &= !last;
                    Some(last)
                });
                if last == Some(true) {
                    report(&shared, id, true);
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

/// Nothing is looked for any more, and nothing is marked: also when its document has gone.
pub fn stop(shared: &Arc<Shared>, id: TabId) {
    let find = ui(|u| {
        let finder = u.tabs.get_mut(&id)?.find.as_mut()?;
        if finder.term.is_empty() {
            return None;
        }
        finder.term.clear();
        finder.asked.clear();
        // A search that is still beginning comes to nothing.
        finder.starts += 1;
        finder.starting = false;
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
        tab.find = Some(Finder {
            find: find.clone(),
            term: String::new(),
            asked: String::new(),
            starts: 0,
            starting: false,
            said: (0, 0),
        });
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

/// Says what the search has found, when it is news (`always`: in any case). Nothing while a search
/// begins: what the engine has then is of the text before.
fn report(shared: &Arc<Shared>, id: TabId, always: bool) {
    let state = ui(|u| {
        let finder = u.tabs.get(&id)?.find.as_ref()?;
        (!finder.starting).then(|| (finder.find.clone(), finder.term.is_empty(), finder.asked.clone()))
    });
    let Some((find, idle, text)) = state else { return };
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
        shared.emit(EngineEvent::Find { tab: id, text, active: now.0, count: now.1 });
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
