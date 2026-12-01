//! The filter of the graph, as the command runs it.

use super::*;
use crate::git::find;
use crate::git::views::{DayCounts, FilterEnd, GraphFilter, TextIn};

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
    }
}

fn filtered(o: &Opened, tips: &[String], filter: &GraphFilter) -> Result<(Vec<String>, FilterEnd), CommandError> {
    let mut ids = Vec::new();
    let days = Some(DayCounts { end: monolith_core::Timestamp(1_700_000_000_000 + 2 * 86_400_000) });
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
    let date = "@1700000100 +0000";
    f.git_dated(date, &f.repo, &["commit", "-q", "--author", author, "--date", date, "-m", "Clamp resize [limits]"]);
    let second = f.head();
    let o = f.open(&id).unwrap();
    let tips = vec![second.clone()];

    let (ids, end) = filtered(&o, &tips, &GraphFilter { text: "[limits]".into(), ..any() }).unwrap();
    assert_eq!((ids, end.matched, end.total, end.more), (vec![second.clone()], 1, 2, false), "words, not patterns");
    assert_eq!(end.days, [1, 0], "each day from the oldest commit's, the words' commits");
    let ki = end.authors.iter().find(|a| a.name == "Ki Other").unwrap();
    assert_eq!((ki.key.as_str(), ki.count), ("ki@example.invalid", 1));

    let ids = |filter: GraphFilter| filtered(&o, &tips, &filter).unwrap().0;
    assert_eq!(ids(GraphFilter { authors: vec!["ki@example.invalid".into()], ..any() }), [second.as_str()]);
    assert_eq!(ids(GraphFilter { text: second[..8].into(), ..any() }), [second.as_str()]);
    let until = Some(monolith_core::Timestamp(1_700_000_200_000));
    assert_eq!(ids(GraphFilter { until, ..any() }), [second.as_str()]);
    let (sent, end) = filtered(&o, &tips, &any()).unwrap();
    assert_eq!((sent.len(), end.matched, end.authors.len()), (0, 2, 2), "keeping all, only the counts are sent");

    for bad in [GraphFilter { text: "a\nb".into(), ..any() }, GraphFilter { text: "(".into(), regex: true, ..any() }] {
        assert!(filtered(&o, &tips, &bad).is_err(), "{bad:?}");
    }
    for bad in ["HEAD", "--all", "0123"] {
        assert!(filtered(&o, &[bad.to_string()], &any()).is_err(), "{bad:?}");
    }
}
