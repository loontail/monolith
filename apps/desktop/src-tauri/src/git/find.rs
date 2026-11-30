//! Finding commits and filtering the graph: the commits a filter keeps, streamed, with the counts
//! Find shows; and the look into what commits changed, batch after batch, until it is
//! done or Stop ends it. Reads only, for views: they end with the last view, a newer filter ends
//! an older one of the same checkout, and a newer look into changes, or Stop, the older one.

use std::ops::ControlFlow;
use std::sync::Arc;

use monolith_git::filter::{self, ChangesEvent, CommitFilter, DayBins, Merges, TextQuery};
use tauri::State;
use tauri::ipc::Channel;

use super::registry::{GitView, Opened};
use super::views::{
    AuthorCount, ChangeHit, ChangeLine, ChangesChunk, ChangesEnd, ChangesQuery, DayRange, FilterChunk, FilterEnd,
    GraphFilter, MergesFilter, Oid,
};
use super::{blocking, git_error, invalid, lock};
use crate::runtime::{CommandError, Runtime};

/// Ids one chunk carries.
const CHUNK: usize = 2_000;
/// Tips one filter starts from at most.
const MAX_TIPS: usize = 50_000;

fn seconds(ms: i64) -> i64 {
    ms.div_euclid(1000)
}

fn commit_filter(f: &GraphFilter) -> CommitFilter {
    let text = f.text.trim();
    CommitFilter {
        text: (!text.is_empty()).then(|| TextQuery {
            text: text.to_string(),
            messages: f.look_in.messages,
            hashes: f.look_in.hashes,
            authors: f.look_in.authors,
            case: f.case,
            regex: f.regex,
        }),
        authors: f.authors.clone(),
        since: f.since.map(|t| seconds(t.0)),
        until: f.until.map(|t| seconds(t.0)),
        paths: f.paths.clone(),
        merges: match f.merges {
            MergesFilter::All => Merges::All,
            MergesFilter::Only => Merges::Only,
            MergesFilter::Without => Merges::Without,
        },
    }
}

/// Nothing to keep out: the ids are not sent, only the counts.
fn keeps_all(f: &GraphFilter) -> bool {
    let look = f.look_in.messages || f.look_in.hashes || f.look_in.authors;
    (f.text.trim().is_empty() || !look)
        && f.authors.is_empty()
        && f.since.is_none()
        && f.until.is_none()
        && f.paths.is_empty()
        && f.merges == MergesFilter::All
}

fn check_tips(tips: &[Oid]) -> Result<(), CommandError> {
    if tips.len() > MAX_TIPS {
        return Err(invalid("too many refs"));
    }
    if tips.iter().any(|t| !monolith_git::checks::is_commit_id(t)) {
        return Err(invalid("not a commit id"));
    }
    Ok(())
}

fn cancelled() -> CommandError {
    CommandError::refused("cancelled", "the filter is not needed any more")
}

/// The commits from `tips` that `filter` keeps, newest first, sent in chunks (none for a filter
/// that keeps every one); with each author's commits and, for `days`, each bar's. A newer filter of
/// the same checkout ends this one.
pub fn filter(
    o: &Opened,
    tips: &[Oid],
    filter: &GraphFilter,
    days: Option<DayRange>,
    send: &mut dyn FnMut(FilterChunk) -> bool,
) -> Result<FilterEnd, CommandError> {
    check_tips(tips)?;
    let token = o.looks.child();
    if let Some(older) = lock(&o.entry.find).replace(token.clone()) {
        older.cancel();
    }
    let bins = days.map(|d| DayBins { end: seconds(d.end.0), count: d.count });
    let mut chunk = FilterChunk::default();
    let mut gone = false;
    let quiet = keeps_all(filter);
    let read = o
        .git
        .filter_commits(o.dir(), tips, &commit_filter(filter), bins, &token, &mut |id| {
            if quiet {
                return ControlFlow::Continue(());
            }
            chunk.ids.push(id.to_string());
            if chunk.ids.len() < CHUNK {
                return ControlFlow::Continue(());
            }
            gone = !send(std::mem::take(&mut chunk));
            if gone { ControlFlow::Break(()) } else { ControlFlow::Continue(()) }
        })
        .map_err(git_error)?;
    if read.stopped || gone {
        return Err(cancelled());
    }
    if !chunk.ids.is_empty() && !send(chunk) {
        return Err(cancelled());
    }
    Ok(FilterEnd {
        matched: read.matched,
        total: read.total,
        more: read.more,
        authors: read
            .authors
            .into_iter()
            .map(|a| AuthorCount {
                key: filter::author_key(&a.name, &a.email),
                name: a.name,
                email: a.email,
                count: a.count,
            })
            .collect(),
        days: read.days,
        bar_days: read.bar_days,
    })
}

/// The commits from `tips` that `filter` keeps (its text aside) whose changes hold `query`'s text,
/// newest first: how far it got and what it found, after each batch. Stop, or a newer look, ends it
/// with what it found so far.
pub fn changes(
    o: &Opened,
    tips: &[Oid],
    filter: &GraphFilter,
    query: &ChangesQuery,
    send: &mut dyn FnMut(ChangesChunk) -> bool,
) -> Result<ChangesEnd, CommandError> {
    check_tips(tips)?;
    let token = o.looks.child();
    if let Some(older) = lock(&o.entry.changes).replace(token.clone()) {
        older.cancel();
    }
    let query = filter::ChangesQuery { text: query.text.trim().to_string(), case: query.case, regex: query.regex };
    // Found while a batch is read, sent with how far it got after it.
    let mut hits: Vec<ChangeHit> = Vec::new();
    let mut gone = false;
    let read = o
        .git
        .search_changes(o.dir(), tips, &commit_filter(filter), &query, &token, &mut |event| match event {
            ChangesEvent::Progress(p) => {
                gone = !send(ChangesChunk { done: p.done, total: p.total, hits: std::mem::take(&mut hits) });
                if gone { ControlFlow::Break(()) } else { ControlFlow::Continue(()) }
            }
            ChangesEvent::Hit(hit) => {
                let lines = hit.lines.into_iter().map(|l| ChangeLine { path: l.path, added: l.added, text: l.text });
                hits.push(ChangeHit { id: hit.id, lines: lines.collect(), more: hit.more });
                ControlFlow::Continue(())
            }
        })
        .map_err(git_error)?;
    if gone || (read.stopped && o.looks.is_cancelled()) {
        return Err(CommandError::refused("cancelled", "the search is not needed any more"));
    }
    // What the last batch found before it was stopped.
    if !hits.is_empty() {
        let _ = send(ChangesChunk { done: read.done, total: read.total, hits });
    }
    Ok(ChangesEnd { done: read.done, total: read.total, found: read.found, more: read.more, stopped: read.stopped })
}

/// Ends the look into changes of a checkout, if one runs.
pub fn stop_changes(o: &Opened) {
    if let Some(token) = lock(&o.entry.changes).take() {
        token.cancel();
    }
}

// ---- Commands ----

/// The commits from `tips` a filter keeps, streamed; with the authors' and the bars' counts.
#[tauri::command]
#[specta::specta]
pub async fn git_filter(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    tips: Vec<Oid>,
    filter: GraphFilter,
    days: Option<DayRange>,
    on_chunk: Channel<FilterChunk>,
) -> Result<FilterEnd, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        let o = view.open(&rt, &repo)?.for_views(&view);
        self::filter(&o, &tips, &filter, days, &mut |chunk| on_chunk.send(chunk).is_ok())
    })
    .await
}

/// The commits from `tips` a filter keeps whose changes hold a text, as they are found.
#[tauri::command]
#[specta::specta]
pub async fn git_search_changes(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    tips: Vec<Oid>,
    filter: GraphFilter,
    query: ChangesQuery,
    on_chunk: Channel<ChangesChunk>,
) -> Result<ChangesEnd, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        let o = view.open(&rt, &repo)?.for_views(&view);
        changes(&o, &tips, &filter, &query, &mut |chunk| on_chunk.send(chunk).is_ok())
    })
    .await
}

/// Stop of the look into changes.
#[tauri::command]
#[specta::specta]
pub async fn git_search_stop(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
) -> Result<(), CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        stop_changes(&view.open(&rt, &repo)?);
        Ok(())
    })
    .await
}
