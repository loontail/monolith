//! Finding commits in a history, and keeping some of them in the graph: one pass of `log` over the
//! commits the tips reach, each told apart here by the text of its message, its id or its author,
//! by who wrote it and by when (commit time, as the graph shows it and orders by). Conditions of different kinds
//! hold together, values of one kind any of them. The same pass counts each author's commits under
//! the other conditions, and the commits of each day of the whole history under the others than
//! time.

use std::collections::{HashMap, HashSet};
use std::ops::ControlFlow;
use std::path::Path;

use regex::{Regex, RegexBuilder};

use crate::checks::is_commit_id;
use crate::graph::{MAX_NAME, cut, tips_input};
use crate::run::{CancelToken, Git, GitError};

/// The longest text looked for, in bytes.
pub const MAX_TEXT: usize = 400;
/// Authors one filter names at most.
pub const MAX_AUTHORS: usize = 100;
/// Ids one filter hands on; past them it only counts.
pub const MAX_MATCHED: u32 = 200_000;
/// Authors counted and handed on, most commits first.
pub const MAX_AUTHOR_COUNTS: usize = 200;
/// Days counted back at most (a hundred years): an older commit is in none.
pub const MAX_DAYS: i64 = 36_600;
/// The biggest compiled pattern.
const REGEX_SIZE: usize = 1 << 20;
const DAY: i64 = 86_400;

/// Where a text is looked for, and how.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TextQuery {
    pub text: String,
    /// Subject and body.
    pub messages: bool,
    /// The start of the id.
    pub hashes: bool,
    /// The author's name and address.
    pub authors: bool,
    /// Letter case counts.
    pub case: bool,
    /// `text` is a regular expression.
    pub regex: bool,
}

/// Which commits are kept.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct CommitFilter {
    pub text: Option<TextQuery>,
    /// Who wrote them, by [`author_key`]: any of them.
    pub authors: Vec<String>,
    /// Commit time, seconds since 1970: from, and before.
    pub since: Option<i64>,
    pub until: Option<i64>,
}

/// The commits are counted by day: each day before `end` (seconds since 1970, the end of the user's
/// today), back to the oldest commit's.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DayCounts {
    pub end: i64,
}

/// An author and the commits of theirs the other conditions keep.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AuthorCount {
    pub name: String,
    pub email: String,
    pub count: u32,
}

/// How a filter's pass ended.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct FilterRead {
    pub matched: u32,
    /// Commits the tips reach, whatever the conditions.
    pub total: u32,
    /// More matched than were handed on ([`MAX_MATCHED`]).
    pub more: bool,
    /// Most commits first, at most [`MAX_AUTHOR_COUNTS`].
    pub authors: Vec<AuthorCount>,
    /// For [`DayCounts`]: the commits of each day the conditions other than time keep, from the
    /// oldest commit's day to the last before the end, oldest first; none without them or commits.
    pub days: Vec<u32>,
    /// It was cancelled, or its consumer had enough.
    pub stopped: bool,
}

/// How an author is named in a filter: the address in lower case, or the name without one.
pub fn author_key(name: &str, email: &str) -> String {
    let email = email.trim();
    if email.is_empty() { name.trim().to_lowercase() } else { email.to_ascii_lowercase() }
}

fn check_text(text: &str) -> Result<(), GitError> {
    if text.is_empty() || text.len() > MAX_TEXT || text.contains(['\0', '\n', '\r']) {
        return Err(GitError::Invalid("not a text to look for".into()));
    }
    Ok(())
}

/// A text as a test of strings.
enum Matcher {
    /// As it is, or in lower case where case does not count.
    Plain {
        text: String,
        case: bool,
    },
    Pattern(Regex),
}

impl Matcher {
    fn new(text: &str, case: bool, regex: bool) -> Result<Matcher, GitError> {
        if !regex {
            return Ok(Matcher::Plain { text: if case { text.to_string() } else { text.to_lowercase() }, case });
        }
        RegexBuilder::new(text)
            .case_insensitive(!case)
            .size_limit(REGEX_SIZE)
            .build()
            .map(Matcher::Pattern)
            .map_err(|_| GitError::Invalid("not a pattern".into()))
    }

    fn holds(&self, hay: &str) -> bool {
        match self {
            Matcher::Plain { text, case: true } => hay.contains(text.as_str()),
            Matcher::Plain { text, case: false } => hay.to_lowercase().contains(text.as_str()),
            Matcher::Pattern(re) => re.is_match(hay),
        }
    }

    /// An id starts with the text (a pattern is tried on it whole).
    fn starts(&self, id: &str) -> bool {
        match self {
            Matcher::Plain { text, .. } => text.len() >= 4 && id.starts_with(&text.to_ascii_lowercase()),
            Matcher::Pattern(re) => re.is_match(id),
        }
    }
}

/// A [`TextQuery`] ready to test commits.
struct TextTest {
    matcher: Matcher,
    messages: bool,
    hashes: bool,
    authors: bool,
}

/// Reads `log -z` records of `fields` NUL-separated fields as they arrive.
struct Fields {
    count: usize,
    partial: Vec<u8>,
    fields: Vec<String>,
}

impl Fields {
    fn new(count: usize) -> Fields {
        Fields { count, partial: Vec::new(), fields: Vec::new() }
    }

    fn feed(
        &mut self,
        bytes: &[u8],
        each: &mut dyn FnMut(&[String]) -> ControlFlow<()>,
    ) -> Result<ControlFlow<()>, String> {
        for piece in bytes.split_inclusive(|b| *b == 0) {
            let Some((0, body)) = piece.split_last().map(|(l, b)| (*l, b)) else {
                self.partial.extend_from_slice(piece);
                continue;
            };
            self.partial.extend_from_slice(body);
            self.fields.push(String::from_utf8_lossy(&self.partial).into_owned());
            self.partial.clear();
            if self.fields.len() == self.count {
                let mut fields = std::mem::take(&mut self.fields);
                fields[0] = fields[0].trim_start_matches('\n').to_string();
                if !is_commit_id(&fields[0]) {
                    return Err(format!("not a commit id: {:?}", fields[0]));
                }
                if each(&fields).is_break() {
                    return Ok(ControlFlow::Break(()));
                }
            }
        }
        Ok(ControlFlow::Continue(()))
    }
}

/// What a filter's pass keeps while git prints.
struct Tally<'a> {
    filter: &'a CommitFilter,
    text: Option<TextTest>,
    authors: HashSet<String>,
    days: Option<DayCounts>,
    /// The commits of each day back from the end the conditions other than time keep.
    per_day: HashMap<i64, u32>,
    /// The days back from the end of the oldest commit read, whatever the conditions.
    oldest: Option<i64>,
    read: FilterRead,
    counts: HashMap<String, AuthorCount>,
}

impl Tally<'_> {
    /// One commit: `[id, name, email, at, message?]`. True when it is kept.
    fn take(&mut self, f: &[String]) -> bool {
        let (id, name, email) = (&f[0], &f[1], &f[2]);
        let at: i64 = f[3].trim().parse().unwrap_or(0);
        self.read.total += 1;
        let text = self.text.as_ref().is_none_or(|t| {
            (t.messages && f.get(4).is_some_and(|m| t.matcher.holds(m.trim_end())))
                || (t.hashes && t.matcher.starts(id))
                || (t.authors && (t.matcher.holds(name) || t.matcher.holds(email)))
        });
        let when = self.filter.since.is_none_or(|s| at >= s) && self.filter.until.is_none_or(|u| at < u);
        let key = author_key(name, email);
        let who = self.authors.is_empty() || self.authors.contains(&key);
        if text && when {
            let count = self.counts.entry(key).or_insert_with(|| AuthorCount {
                name: cut(name, MAX_NAME),
                email: cut(email, MAX_NAME),
                count: 0,
            });
            count.count += 1;
        }
        // A commit of the future counts as today's; one without a time, or older than the days
        // counted, is in no day.
        if let Some(days) = self.days
            && at > 0
        {
            let back = (days.end - 1 - at).max(0) / DAY;
            if back < MAX_DAYS {
                self.oldest = Some(self.oldest.map_or(back, |o| o.max(back)));
                if text && who {
                    *self.per_day.entry(back).or_insert(0) += 1;
                }
            }
        }
        let kept = text && when && who;
        if kept {
            self.read.matched += 1;
        }
        kept
    }

    /// The days in order, from the oldest commit's to the last before the end.
    fn count_days(&mut self) {
        let (Some(_), Some(oldest)) = (self.days, self.oldest) else { return };
        let mut days = vec![0; usize::try_from(oldest + 1).unwrap_or(0)];
        for (back, n) in &self.per_day {
            if let Some(slot) = usize::try_from(oldest - back).ok().and_then(|i| days.get_mut(i)) {
                *slot += n;
            }
        }
        self.read.days = days;
    }
}

impl Git {
    /// The commits `tips` reach that `filter` keeps, newest first, handed to `each` (at most
    /// [`MAX_MATCHED`]); with the authors' counts and, for `days`, the commits of each day.
    pub fn filter_commits(
        &self,
        dir: &Path,
        tips: &[String],
        filter: &CommitFilter,
        days: Option<DayCounts>,
        cancel: &CancelToken,
        each: &mut dyn FnMut(&str) -> ControlFlow<()>,
    ) -> Result<FilterRead, GitError> {
        if filter.authors.len() > MAX_AUTHORS || filter.authors.iter().any(|a| a.len() > MAX_NAME * 2) {
            return Err(GitError::Invalid("too many authors".into()));
        }
        let text = match &filter.text {
            Some(q) if q.messages || q.hashes || q.authors => {
                check_text(&q.text)?;
                let matcher = Matcher::new(&q.text, q.case, q.regex)?;
                Some(TextTest { matcher, messages: q.messages, hashes: q.hashes, authors: q.authors })
            }
            _ => None,
        };
        let mut tally = Tally {
            filter,
            authors: filter.authors.iter().map(|a| a.trim().to_lowercase()).collect(),
            days,
            per_day: HashMap::new(),
            oldest: None,
            read: FilterRead::default(),
            counts: HashMap::new(),
            text,
        };
        if tips.is_empty() {
            return Ok(tally.read);
        }
        let body = tally.text.as_ref().is_some_and(|t| t.messages);
        // Commit time, the time the graph's order goes by (a rebased commit's author time is older).
        let format = if body { "--format=%H%x00%an%x00%ae%x00%ct%x00%B" } else { "--format=%H%x00%an%x00%ae%x00%ct" };
        let args = ["log", "-z", "--no-decorate", "--no-notes", format, "--ignore-missing", "--stdin"];
        let spec = self.read_spec(dir, &args).stdin(tips_input(tips)?).long().cancel(cancel);
        let mut fields = Fields::new(if body { 5 } else { 4 });
        let mut bad = None;
        let mut stopped = false;
        let out = self.stream(spec, &mut |bytes| {
            let mut take = |f: &[String]| {
                if !tally.take(f) {
                    return ControlFlow::Continue(());
                }
                if tally.read.matched > MAX_MATCHED {
                    tally.read.more = true;
                    return ControlFlow::Continue(());
                }
                let next = each(&f[0]);
                stopped |= next.is_break();
                next
            };
            match fields.feed(bytes, &mut take) {
                Ok(next) => next,
                Err(e) => {
                    bad = Some(e);
                    ControlFlow::Break(())
                }
            }
        });
        if let Some(detail) = bad {
            return Err(GitError::Parse { command: "log".into(), detail });
        }
        match out {
            Ok(out) if out.stopped || out.success() => {}
            Ok(out) => return Err(out.failure()),
            Err(GitError::Cancelled { .. }) => stopped = true,
            Err(e) => return Err(e),
        }
        tally.count_days();
        let mut read = tally.read;
        read.stopped = stopped;
        let mut authors: Vec<AuthorCount> = tally.counts.into_values().collect();
        authors.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));
        authors.truncate(MAX_AUTHOR_COUNTS);
        read.authors = authors;
        Ok(read)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::testing::{git, git_ok, head, init_repo, snapshot};

    /// A commit at `at` by `who` (`Name <mail>`) that writes `text` into `file`.
    fn commit(git: &Git, repo: &Path, who: &str, at: i64, file: &str, text: &str, message: &str) -> String {
        let path = repo.join(file);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, text).unwrap();
        git_ok(git, repo, &["add", "-A"]);
        // Written and committed at `at`: the filter goes by commit time.
        let dated = crate::testing::with_env(&[("GIT_COMMITTER_DATE", &format!("@{at} +0000"))]).unwrap();
        git_ok(
            &dated,
            repo,
            &["commit", "-q", &format!("--author={who}"), &format!("--date=@{at} +0000"), "-m", message],
        );
        head(git, repo)
    }

    fn filtered(git: &Git, repo: &Path, tips: &[String], filter: &CommitFilter) -> (Vec<String>, FilterRead) {
        let mut ids = Vec::new();
        let read = git
            .filter_commits(
                repo,
                tips,
                filter,
                Some(DayCounts { end: 1_700_000_000 + 3 * DAY }),
                &CancelToken::new(),
                &mut |id| {
                    ids.push(id.to_string());
                    ControlFlow::Continue(())
                },
            )
            .unwrap();
        (ids, read)
    }

    fn text(text: &str) -> TextQuery {
        TextQuery { text: text.into(), messages: true, hashes: true, authors: true, case: false, regex: false }
    }

    const KIM: &str = "Kim Lee <Kim@x.invalid>";
    const SAM: &str = "Sam Reed <sam@x.invalid>";

    /// Five commits of Kim and Sam over three days, and a merge.
    fn history(git: &Git, repo: &Path) -> Vec<String> {
        let day = 1_700_000_000;
        let a = commit(
            git,
            repo,
            KIM,
            day + 10,
            "crates/pty/src/a.rs",
            "let x = 1;\n",
            "Clamp the resize\n\nThe pseudo console refused it.",
        );
        let b = commit(git, repo, SAM, day + 20, "docs/b.md", "notes\n", "Write the notes");
        git_ok(git, repo, &["switch", "-q", "-c", "side"]);
        let c =
            commit(git, repo, KIM, day + DAY + 5, "crates/pty/src/c.rs", "let y = x.clamp(1, 9);\n", "Limit the sizes");
        git_ok(git, repo, &["switch", "-q", "main"]);
        let d = commit(git, repo, SAM, day + DAY + 50, "apps/ui/view.svelte", "<p/>\n", "A view");
        git_ok(git, repo, &["merge", "-q", "--no-ff", "-m", "Merge side", "side"]);
        let e = head(git, repo);
        vec![a, b, c, d, e]
    }

    #[test]
    fn conditions_of_each_kind_hold_together() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let [a, b, c, d, e] = <[String; 5]>::try_from(history(&git, &repo)).unwrap();
        let tips = vec![head(&git, &repo), "0123456789".repeat(4)];
        let before = snapshot(&repo.join(".git"));
        let ids = |filter: CommitFilter| {
            let mut found = filtered(&git, &repo, &tips, &filter).0;
            found.sort();
            found
        };
        let sorted = |mut v: Vec<&String>| {
            v.sort();
            v.into_iter().cloned().collect::<Vec<_>>()
        };

        // Nothing asked: everything, the first commit of `init_repo` too.
        let (all, read) = filtered(&git, &repo, &tips, &CommitFilter::default());
        assert_eq!((all.len(), read.matched, read.total, read.more, read.stopped), (6, 6, 6, false, false));
        assert_eq!(all[0], e, "newest first");

        // The text: a message's body, an id's start, an author; case aside, or not.
        assert_eq!(ids(CommitFilter { text: Some(text("PSEUDO")), ..Default::default() }), [a.as_str()]);
        assert_eq!(ids(CommitFilter { text: Some(text(&c[..7])), ..Default::default() }), [c.as_str()]);
        assert_eq!(ids(CommitFilter { text: Some(text("sam reed")), ..Default::default() }), sorted(vec![&b, &d]));
        let cased = TextQuery { case: true, ..text("pseudo") };
        assert_eq!(ids(CommitFilter { text: Some(cased), ..Default::default() }), [a.as_str()]);
        let cased = TextQuery { case: true, ..text("PSEUDO") };
        assert!(ids(CommitFilter { text: Some(cased), ..Default::default() }).is_empty());
        let only_messages = TextQuery { authors: false, hashes: false, ..text("sam") };
        assert!(ids(CommitFilter { text: Some(only_messages), ..Default::default() }).is_empty());
        let pattern = TextQuery { regex: true, ..text("^(clamp|limit) the") };
        assert_eq!(ids(CommitFilter { text: Some(pattern), ..Default::default() }), sorted(vec![&a, &c]));
        let literal = TextQuery { ..text("(clamp") };
        assert!(ids(CommitFilter { text: Some(literal), ..Default::default() }).is_empty(), "a text, not a pattern");

        // Authors by their keys (any of them), time; together.
        let kim = author_key("Kim Lee", "Kim@x.invalid");
        assert_eq!(kim, "kim@x.invalid");
        assert_eq!(ids(CommitFilter { authors: vec![kim.clone()], ..Default::default() }), sorted(vec![&a, &c]));
        // The first commit and the merge were made now.
        let init = git_ok(&git, &repo, &["rev-list", "--max-parents=0", "HEAD"]);
        let since = Some(1_700_000_000 + DAY);
        assert_eq!(ids(CommitFilter { since, ..Default::default() }), sorted(vec![&c, &d, &e, &init]));
        let upto = Some(1_700_000_000 + 2 * DAY);
        assert_eq!(ids(CommitFilter { since, until: upto, ..Default::default() }), sorted(vec![&c, &d]));
        assert_eq!(
            ids(CommitFilter { since: Some(1_700_000_000), until: since, ..Default::default() }),
            sorted(vec![&a, &b])
        );
        let both = CommitFilter { authors: vec![kim.clone()], since, ..Default::default() };
        assert_eq!(ids(both), [c.as_str()]);

        // Each author's commits under the other conditions, the days' under those other than time.
        let (_, read) = filtered(&git, &repo, &tips, &CommitFilter { authors: vec![kim], since, ..Default::default() });
        let counts: Vec<(&str, u32)> = read.authors.iter().map(|a| (a.name.as_str(), a.count)).collect();
        assert_eq!(counts, [("Test", 2), ("Kim Lee", 1), ("Sam Reed", 1)]);
        assert_eq!(read.days, [1, 1, 0], "Kim's commits by day, whatever the time");
        assert_eq!((read.matched, read.total), (1, 6));
        // Every day from the oldest commit's to the end's, the empty ones too; none asked, none.
        let kim = CommitFilter { authors: vec![author_key("", "kim@x.invalid")], ..Default::default() };
        let days = |filter: &CommitFilter, days: Option<DayCounts>| {
            let read =
                git.filter_commits(&repo, &tips, filter, days, &CancelToken::new(), &mut |_| ControlFlow::Continue(()));
            read.unwrap().days
        };
        assert_eq!(days(&kim, Some(DayCounts { end: 1_700_000_000 + 10 * DAY })), [1, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
        let all = CommitFilter::default();
        assert_eq!(
            days(&all, Some(DayCounts { end: 1_700_000_000 + 2 * DAY })),
            [2, 4],
            "what is made later is the last day's"
        );
        assert!(days(&kim, None).is_empty());

        // What git must not take.
        for bad in [
            CommitFilter { text: Some(text("a\nb")), ..Default::default() },
            CommitFilter { text: Some(TextQuery { regex: true, ..text("(") }), ..Default::default() },
        ] {
            assert!(
                git.filter_commits(&repo, &tips, &bad, None, &CancelToken::new(), &mut |_| ControlFlow::Continue(()))
                    .is_err(),
                "{bad:?}"
            );
        }
        assert_eq!(filtered(&git, &repo, &[], &CommitFilter::default()).1.total, 0);
        assert_eq!(snapshot(&repo.join(".git")), before);
    }

    #[test]
    fn a_filter_is_left_early_by_its_reader_or_a_token() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        history(&git, &repo);
        let tips = vec![head(&git, &repo)];
        let mut seen = 0;
        let read = git
            .filter_commits(&repo, &tips, &CommitFilter::default(), None, &CancelToken::new(), &mut |_| {
                seen += 1;
                ControlFlow::Break(())
            })
            .unwrap();
        assert!(read.stopped && seen == 1);
        let token = CancelToken::new();
        token.cancel();
        let read = git
            .filter_commits(&repo, &tips, &CommitFilter::default(), None, &token, &mut |_| ControlFlow::Continue(()))
            .unwrap();
        assert!(read.stopped);
    }
}
