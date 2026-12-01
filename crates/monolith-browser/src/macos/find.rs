//! Find in page: WebKit's own search, which selects each match and scrolls to it, with no window
//! of its own. WebKit tells whether there is a match, not how many: the count is read from the
//! main frame's text by a script in a world of its own, which the page cannot see, and so is the
//! count of that text (a match inside a frame is found and selected, but not counted). The match
//! that is marked is counted from the first one found.

use std::sync::Arc;

use block2::RcBlock;
use objc2::MainThreadMarker;
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2_foundation::{NSError, NSNumber, NSString, ns_string};
use objc2_web_kit::{WKContentWorld, WKFindConfiguration, WKFindResult};

use super::{Shared, ui, view_of};
use crate::engine::{EngineEvent, EngineResult, FindRequest, MAX_FIND, TabId};

/// The most matches that are counted.
const MAX_COUNT: u32 = 100_000;

/// A tab's search.
#[derive(Default)]
pub struct Finder {
    /// What is looked for; empty: nothing.
    term: String,
    /// What the host asked for, as it asked: every report names it.
    asked: String,
    /// Searches begun so far: only the last one's answer counts.
    starts: u64,
    /// The last search has not answered yet.
    starting: bool,
    active: u32,
    count: u32,
}

/// The text as it is looked for.
fn term_of(text: &str) -> String {
    text.chars().filter(|c| !c.is_control()).take(MAX_FIND).collect()
}

/// The script that counts the matches in the main frame's text (and drops the selection, so that
/// the search begins at the top).
fn count_script(term: &str) -> String {
    let literal = serde_json::to_string(term).unwrap_or_else(|_| "\"\"".to_string());
    format!(
        "(() => {{ const n = {literal}.toLocaleLowerCase(); const s = getSelection(); if (s) s.removeAllRanges(); \
         const b = document.body; if (!b || !n) return 0; const h = (b.innerText || '').toLocaleLowerCase(); \
         let c = 0, i = 0; while (c < {MAX_COUNT} && (i = h.indexOf(n, i)) !== -1) {{ c++; i += n.length; }} return c; }})()"
    )
}

const CLEAR_SCRIPT: &str = "(() => { const s = getSelection(); if (s) s.removeAllRanges(); return 0; })()";

pub fn request(shared: &Arc<Shared>, mtm: MainThreadMarker, id: TabId, request: FindRequest) -> EngineResult<()> {
    view_of(id)?;
    match request {
        FindRequest::Start { text } => start(shared, mtm, id, &text),
        FindRequest::Next => step(shared, mtm, id, true),
        FindRequest::Previous => step(shared, mtm, id, false),
        FindRequest::Stop => stop(shared, mtm, id),
    }
    Ok(())
}

fn world(mtm: MainThreadMarker) -> Retained<WKContentWorld> {
    // SAFETY: a named world of the app's own, on the main thread.
    unsafe { WKContentWorld::worldWithName(ns_string!("monolith-find"), mtm) }
}

/// Runs a script of the search's in its own world; `then` gets its number.
fn run(mtm: MainThreadMarker, id: TabId, script: &str, then: impl FnOnce(u32) + 'static) {
    let Ok(view) = view_of(id) else { return };
    let then = super::once(then);
    let block = RcBlock::new(move |value: *mut AnyObject, _error: *mut NSError| {
        // SAFETY: WebKit hands a valid object or none.
        let n = unsafe { value.as_ref() }
            .and_then(|v| v.downcast_ref::<NSNumber>())
            .map_or(0, |n| u32::try_from(n.as_i64()).unwrap_or(0));
        then(n);
    });
    // SAFETY: strings and a block that outlive the call, on the main thread.
    unsafe {
        view.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
            &NSString::from_str(script),
            None,
            &world(mtm),
            Some(&block),
        );
    }
}

/// WebKit's search from where the last one ended; `then` hears whether it found one.
fn find(mtm: MainThreadMarker, id: TabId, term: &str, backwards: bool, then: impl FnOnce(bool) + 'static) {
    let Ok(view) = view_of(id) else { return };
    let then = super::once(then);
    let block = RcBlock::new(move |result: std::ptr::NonNull<WKFindResult>| {
        // SAFETY: WebKit hands a valid result.
        then(unsafe { result.as_ref().matchFound() });
    });
    // SAFETY: plain calls on the main thread.
    unsafe {
        let config = WKFindConfiguration::new(mtm);
        config.setBackwards(backwards);
        config.setCaseSensitive(false);
        config.setWraps(true);
        view.findString_withConfiguration_completionHandler(&NSString::from_str(term), Some(&config), &block);
    }
}

fn start(shared: &Arc<Shared>, mtm: MainThreadMarker, id: TabId, text: &str) {
    let term = term_of(text);
    if term.is_empty() {
        return stop(shared, mtm, id);
    }
    // The same again goes on: it is told apart by what is said of it.
    let same = ui(|u| {
        let f = &mut u.tabs.get_mut(&id)?.find;
        (f.term == term).then(|| {
            f.asked = text.to_string();
            (!f.starting).then_some((f.active, f.count))
        })
    });
    if let Some(said) = same {
        if let Some((active, count)) = said {
            shared.emit(EngineEvent::Find { tab: id, text: text.to_string(), active, count });
        }
        return;
    }
    let Some(begun) = ui(|u| {
        let f = &mut u.tabs.get_mut(&id)?.find;
        f.term.clone_from(&term);
        f.asked = text.to_string();
        f.starts += 1;
        f.starting = true;
        (f.active, f.count) = (0, 0);
        Some(f.starts)
    }) else {
        return;
    };
    let shared = Arc::clone(shared);
    run(mtm, id, &count_script(&term), move |count| {
        let term2 = term.clone();
        find(mtm, id, &term2, false, move |found| {
            let last = ui(|u| {
                let f = &mut u.tabs.get_mut(&id)?.find;
                let last = f.starts == begun && f.starting;
                if last {
                    f.starting = false;
                    f.active = u32::from(found);
                    // A match WebKit found in a frame is one, whatever the main frame's text says.
                    f.count = if found { count.max(1) } else { 0 };
                }
                Some(last)
            });
            if last == Some(true) {
                report(&shared, id);
            }
        });
    });
}

fn step(shared: &Arc<Shared>, mtm: MainThreadMarker, id: TabId, forward: bool) {
    let term = ui(|u| {
        let f = &u.tabs.get(&id)?.find;
        (!f.term.is_empty()).then(|| (f.term.clone(), f.starts))
    });
    // Nothing is looked for: there is no next one.
    let Some((term, begun)) = term else { return };
    let shared = Arc::clone(shared);
    find(mtm, id, &term, !forward, move |found| {
        let moved = ui(|u| {
            let f = &mut u.tabs.get_mut(&id)?.find;
            if f.starts != begun || f.starting {
                return Some(false);
            }
            if !found {
                (f.active, f.count) = (0, 0);
            } else if f.count > 0 {
                f.active = if forward { f.active % f.count + 1 } else { (f.active + f.count - 2) % f.count + 1 };
            }
            Some(true)
        });
        if moved == Some(true) {
            report(&shared, id);
        }
    });
}

/// Nothing is looked for any more, and nothing is marked: also when its document has gone.
pub fn stop(shared: &Arc<Shared>, mtm: MainThreadMarker, id: TabId) {
    let was = ui(|u| {
        let f = &mut u.tabs.get_mut(&id)?.find;
        if f.term.is_empty() {
            return None;
        }
        f.term.clear();
        f.asked.clear();
        // A search that is still beginning comes to nothing.
        f.starts += 1;
        f.starting = false;
        (f.active, f.count) = (0, 0);
        Some(())
    });
    if was.is_none() {
        return;
    }
    run(mtm, id, CLEAR_SCRIPT, |_| {});
    report(shared, id);
}

fn report(shared: &Arc<Shared>, id: TabId) {
    let Some((text, active, count)) = ui(|u| {
        let f = &u.tabs.get(&id)?.find;
        Some((f.asked.clone(), f.active, f.count))
    }) else {
        return;
    };
    shared.emit(EngineEvent::Find { tab: id, text, active, count });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_term_is_plain_and_short_and_quoted_in_the_script() {
        assert_eq!(term_of("a\r\nb\u{7}\tc"), "abc");
        assert_eq!(term_of(&"\u{44f}".repeat(300)).chars().count(), MAX_FIND);
        let script = count_script("\"); alert(1); (\"");
        assert!(script.contains(r#""\"); alert(1); (\"".toLocaleLowerCase()"#), "{script}");
        assert!(!script.contains('\n'));
    }
}
