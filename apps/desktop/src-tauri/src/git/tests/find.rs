//! The filter of the graph and the look into what commits changed, as the commands run them.

use super::*;
use crate::git::find;
use crate::git::views::{ChangesChunk, ChangesQuery, DayRange, FilterEnd, GraphFilter, MergesFilter, TextIn};

/// The commits from `tips` whose message, id or author holds `text`, through the command's read.
pub(super) fn texts(o: &Opened, tips: &[String], text: &str) -> Result<Vec<String>, CommandError> {
    let mut ids = Vec::new();
    find::filter(o, tips, &GraphFilter { text: text.into(), ..any() }, None, &mut |chunk| {
        ids.extend(chunk.ids);
        true
    })?;
    Ok(ids)
}

/// A filter that keeps everything.
pub(super) fn any() -> GraphFilter {
    GraphFilter {
        text: String::new(),
        look_in: TextIn { messages: true, hashes: true, authors: true },
        case: false,
        regex: false,
        authors: Vec::new(),
        since: None,
        until: None,
        paths: Vec::new(),
        merges: MergesFilter::All,
    }
}

fn filtered(o: &Opened, tips: &[String], filter: &GraphFilter) -> Result<(Vec<String>, FilterEnd), CommandError> {
    let mut ids = Vec::new();
    let days = Some(DayRange { end: monolith_core::Timestamp(1_700_000_000_000 + 2 * 86_400_000), count: 2 });
    let end = find::filter(o, tips, filter, days, &mut |chunk| {
        ids.extend(chunk.ids);
        true
    })?;
    Ok((ids, end))
}

#[test]
fn a_filter_keeps_commits_and_counts_their_authors_and_days() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("crates/pty/a.rs", "let x = 1;\n");
    f.git(&f.repo, &["add", "-A"]);
    let author = "Ki Other <Ki@example.invalid>";
    f.git(&f.repo, &["commit", "-q", "--author", author, "--date", "@1700000100 +0000", "-m", "Clamp resize [limits]"]);
    let second = f.head();
    let o = f.open(&id).unwrap();
    let tips = vec![second.clone()];

    let (ids, end) = filtered(&o, &tips, &GraphFilter { text: "[limits]".into(), ..any() }).unwrap();
    assert_eq!((ids, end.matched, end.total, end.more), (vec![second.clone()], 1, 2, false), "words, not patterns");
    assert_eq!((end.days, end.bar_days), (vec![1, 0], 1));
    let ki = end.authors.iter().find(|a| a.name == "Ki Other").unwrap();
    assert_eq!((ki.key.as_str(), ki.count), ("ki@example.invalid", 1));

    let ids = |filter: GraphFilter| filtered(&o, &tips, &filter).unwrap().0;
    assert_eq!(ids(GraphFilter { authors: vec!["ki@example.invalid".into()], ..any() }), [second.as_str()]);
    assert_eq!(ids(GraphFilter { paths: vec!["crates/pty/".into()], ..any() }), [second.as_str()]);
    assert_eq!(ids(GraphFilter { text: second[..8].into(), ..any() }), [second.as_str()]);
    let until = Some(monolith_core::Timestamp(1_700_000_200_000));
    assert_eq!(ids(GraphFilter { until, ..any() }), [second.as_str()]);
    assert!(ids(GraphFilter { merges: MergesFilter::Only, ..any() }).is_empty());
    let (sent, end) = filtered(&o, &tips, &any()).unwrap();
    assert_eq!((sent.len(), end.matched, end.authors.len()), (0, 2, 2), "keeping all, only the counts are sent");

    for bad in [
        GraphFilter { text: "a\nb".into(), ..any() },
        GraphFilter { paths: vec!["../outside".into()], ..any() },
        GraphFilter { paths: vec!["C:/Windows".into()], ..any() },
        GraphFilter { text: "(".into(), regex: true, ..any() },
    ] {
        assert!(filtered(&o, &tips, &bad).is_err(), "{bad:?}");
    }
    for bad in ["HEAD", "--all", "0123"] {
        assert!(filtered(&o, &[bad.to_string()], &any()).is_err(), "{bad:?}");
    }
}

#[test]
fn changes_are_looked_into_until_stop() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("src/size.rs", "let cols = cols.clamp(1, MAX);\n");
    let found = f.commit(&f.repo, "Clamp the columns");
    let o = f.open(&id).unwrap();
    let tips = vec![found.clone()];
    let query = ChangesQuery { text: "clamp(".into(), case: false, regex: false };
    let mut chunks: Vec<ChangesChunk> = Vec::new();
    let end = find::changes(&o, &tips, &any(), &query, &mut |chunk| {
        chunks.push(chunk);
        true
    })
    .unwrap();
    assert_eq!((end.found, end.done, end.total, end.stopped), (1, 2, 2, false));
    let hits: Vec<_> = chunks.iter().flat_map(|c| &c.hits).collect();
    assert_eq!(hits.len(), 1);
    assert_eq!((hits[0].id.as_str(), hits[0].lines[0].path.as_str()), (found.as_str(), "src/size.rs"));
    assert_eq!(chunks[0].total, 2, "how many there are, before the first batch");

    // Stop ends it with what it found so far.
    f.runs.hold_command(Some("--no-walk=unsorted"));
    let before = f.runs.held();
    std::thread::scope(|s| {
        let running = s.spawn(|| find::changes(&o, &tips, &any(), &query, &mut |_| true));
        while f.runs.held() == before {
            std::thread::sleep(Duration::from_millis(10));
        }
        find::stop_changes(&o);
        let end = running.join().unwrap().unwrap();
        assert!(end.stopped && end.found == 0);
    });
    f.runs.hold_command(None);
}
