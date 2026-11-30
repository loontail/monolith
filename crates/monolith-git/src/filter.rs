//! Finding commits in a history, and keeping some of them in the graph: one pass of `log` over the
//! commits the tips reach, the files a path names (`-- <pathspec>`), and the rest told apart here:
//! the text of a message, an id or an author, who wrote it, when (author time, as the graph shows
//! it) and whether it merges. Conditions of different kinds hold together, values of one kind any
//! of them. The same pass counts each author's commits under the other conditions, and the commits
//! of the whole history under the others than time as bars of some days each. The look into what
//! commits changed (`-S`, `-G`)
//! reads every diff: it goes batch after batch over the commits the other conditions keep, so it
//! says how far it got and stops between two batches or in one.

use std::collections::{HashMap, HashSet};
use std::ops::ControlFlow;
use std::path::Path;

use regex::{Regex, RegexBuilder};

use crate::checks::{is_commit_id, plain_path};
use crate::graph::{MAX_NAME, cut, tips_input};
use crate::run::{CancelToken, Git, GitError};

/// The longest text looked for, in bytes.
pub const MAX_TEXT: usize = 400;
/// Authors and paths one filter names at most.
pub const MAX_AUTHORS: usize = 100;
pub const MAX_PATHS: usize = 50;
/// Ids one filter hands on; past them it only counts.
pub const MAX_MATCHED: u32 = 200_000;
/// Authors counted and handed on, most commits first.
pub const MAX_AUTHOR_COUNTS: usize = 200;
/// Bars of the When histogram at most.
pub const MAX_BARS: u32 = 366;
/// Commits the look into changes goes through at most, and how many one git reads at a time.
pub const MAX_SEARCHED: usize = 500_000;
pub const BATCH: usize = 400;
/// Lines shown of a commit's changes that hold the text, and the longest of them, in characters.
pub const HIT_LINES: usize = 3;
const HIT_LINE: usize = 300;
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

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Merges {
    #[default]
    All,
    Only,
    Without,
}

/// Which commits are kept.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct CommitFilter {
    pub text: Option<TextQuery>,
    /// Who wrote them, by [`author_key`]: any of them.
    pub authors: Vec<String>,
    /// Author time, seconds since 1970: from, and before.
    pub since: Option<i64>,
    pub until: Option<i64>,
    /// Files and folders relative to the top level, `/` between names, or masks with `*`, `?` or
    /// `[`: commits that changed any of them.
    pub paths: Vec<String>,
    pub merges: Merges,
}

/// The bars of the When histogram: `count` of them over the whole history, the last one ending at
/// `end` (seconds since 1970, the end of the user's today), each as many days as the oldest commit
/// needs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DayBins {
    pub end: i64,
    pub count: u32,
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
    /// Commits of each bar of the asked-for histogram the conditions other than time keep, the
    /// oldest bar first; none without one.
    pub days: Vec<u32>,
    /// The days each bar holds.
    pub bar_days: u32,
    /// It was cancelled, or its consumer had enough.
    pub stopped: bool,
}

/// What is looked for in the changes: `-S` counts a text's places, `-G` a pattern's lines.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChangesQuery {
    pub text: String,
    pub case: bool,
    pub regex: bool,
}

/// A changed line of a commit that holds the text.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChangeLine {
    pub path: String,
    /// Added; else taken away.
    pub added: bool,
    pub text: String,
}

/// A commit whose changes hold the text, and a few of their lines that do.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChangeHit {
    pub id: String,
    pub lines: Vec<ChangeLine>,
    /// Further lines that hold it.
    pub more: u32,
}

/// What the look into changes tells as it goes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ChangesEvent {
    /// How far it got: before the first batch, and after each.
    Progress(ChangesRead),
    Hit(ChangeHit),
}

/// How the look into changes went.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ChangesRead {
    /// Commits looked through, of `total`.
    pub done: u32,
    pub total: u32,
    pub found: u32,
    /// There were more commits than [`MAX_SEARCHED`].
    pub more: bool,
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

/// The pathspecs of the paths: literal, or a mask with `*`, `?` or `[`, from the top level.
fn pathspecs(paths: &[String]) -> Result<Vec<String>, GitError> {
    if paths.len() > MAX_PATHS {
        return Err(GitError::Invalid("too many paths".into()));
    }
    paths
        .iter()
        .map(|path| {
            let path = path.trim().trim_end_matches('/');
            if !plain_path(path) || path.contains('\\') {
                return Err(GitError::Invalid(format!("not a path of the repository: {path:?}")));
            }
            let glob = path.contains(['*', '?', '[']);
            Ok(format!(":(top,{}){path}", if glob { "glob" } else { "literal" }))
        })
        .collect()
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
    days: Option<DayBins>,
    /// The commits of each day before the histogram's end the conditions other than time keep.
    per_day: HashMap<i64, u32>,
    /// The days before the end of the oldest commit read, whatever the conditions.
    oldest: i64,
    read: FilterRead,
    counts: HashMap<String, AuthorCount>,
}

impl Tally<'_> {
    /// One commit: `[id, parents, name, email, at, message?]`. True when it is kept.
    fn take(&mut self, f: &[String]) -> bool {
        let (id, parents, name, email) = (&f[0], &f[1], &f[2], &f[3]);
        let at: i64 = f[4].trim().parse().unwrap_or(0);
        self.read.total += 1;
        let merge = parents.split(' ').filter(|p| !p.is_empty()).count() > 1;
        let merges = match self.filter.merges {
            Merges::All => true,
            Merges::Only => merge,
            Merges::Without => !merge,
        };
        let text = self.text.as_ref().is_none_or(|t| {
            (t.messages && f.get(5).is_some_and(|m| t.matcher.holds(m.trim_end())))
                || (t.hashes && t.matcher.starts(id))
                || (t.authors && (t.matcher.holds(name) || t.matcher.holds(email)))
        });
        let when = self.filter.since.is_none_or(|s| at >= s) && self.filter.until.is_none_or(|u| at < u);
        let key = author_key(name, email);
        let who = self.authors.is_empty() || self.authors.contains(&key);
        if merges && text && when {
            let count = self.counts.entry(key).or_insert_with(|| AuthorCount {
                name: cut(name, MAX_NAME),
                email: cut(email, MAX_NAME),
                count: 0,
            });
            count.count += 1;
        }
        // A commit of the future counts as today's; one without a time is in no bar.
        if let Some(bins) = self.days
            && at > 0
        {
            let back = (bins.end - 1 - at).max(0) / DAY;
            self.oldest = self.oldest.max(back);
            if merges && text && who {
                *self.per_day.entry(back).or_insert(0) += 1;
            }
        }
        let kept = merges && text && when && who;
        if kept {
            self.read.matched += 1;
        }
        kept
    }

    /// The days counted into bars of the same number of days each, enough for the oldest commit.
    fn bars(&mut self) {
        let Some(bins) = self.days else { return };
        let count = i64::from(bins.count.max(1));
        let span = self.oldest / count + 1;
        let mut days = vec![0; usize::try_from(count).unwrap_or(0)];
        for (back, n) in &self.per_day {
            let bar = usize::try_from(count - 1 - back / span).unwrap_or(usize::MAX);
            if let Some(slot) = days.get_mut(bar) {
                *slot += n;
            }
        }
        self.read.days = days;
        self.read.bar_days = u32::try_from(span).unwrap_or(u32::MAX);
    }
}

impl Git {
    /// The commits `tips` reach that `filter` keeps, newest first, handed to `each` (at most
    /// [`MAX_MATCHED`]); with the authors' counts and, for `days`, the commits of each bar.
    pub fn filter_commits(
        &self,
        dir: &Path,
        tips: &[String],
        filter: &CommitFilter,
        days: Option<DayBins>,
        cancel: &CancelToken,
        each: &mut dyn FnMut(&str) -> ControlFlow<()>,
    ) -> Result<FilterRead, GitError> {
        let specs = pathspecs(&filter.paths)?;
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
        let days = days.map(|d| DayBins { count: d.count.clamp(1, MAX_BARS), ..d });
        let mut tally = Tally {
            filter,
            authors: filter.authors.iter().map(|a| a.trim().to_lowercase()).collect(),
            days,
            per_day: HashMap::new(),
            oldest: 0,
            read: FilterRead::default(),
            counts: HashMap::new(),
            text,
        };
        if tips.is_empty() {
            tally.bars();
            return Ok(tally.read);
        }
        let body = tally.text.as_ref().is_some_and(|t| t.messages);
        let format = if body {
            "--format=%H%x00%P%x00%an%x00%ae%x00%at%x00%B"
        } else {
            "--format=%H%x00%P%x00%an%x00%ae%x00%at"
        };
        let mut args = vec!["log", "-z", "--no-decorate", "--no-notes", format, "--ignore-missing", "--stdin"];
        if !specs.is_empty() {
            args.push("--");
            args.extend(specs.iter().map(String::as_str));
        }
        let spec = self.read_spec(dir, &args).stdin(tips_input(tips)?).long().cancel(cancel);
        let mut fields = Fields::new(if body { 6 } else { 5 });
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
        tally.bars();
        let mut read = tally.read;
        read.stopped = stopped;
        let mut authors: Vec<AuthorCount> = tally.counts.into_values().collect();
        authors.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));
        authors.truncate(MAX_AUTHOR_COUNTS);
        read.authors = authors;
        // With paths git printed only the commits that changed them.
        if !specs.is_empty() && !stopped {
            let spec = self
                .read_spec(dir, &["rev-list", "--count", "--ignore-missing", "--stdin"])
                .stdin(tips_input(tips)?)
                .long()
                .cancel(cancel);
            read.total = self.execute(spec)?.ok()?.text().trim().parse().unwrap_or(read.total);
        }
        Ok(read)
    }

    /// The commits `tips` reach that `filter` keeps (its text aside) and whose changes hold
    /// `query`'s text, newest first: each to `each` with the lines that hold it, and how far it got
    /// before the first batch and after each.
    pub fn search_changes(
        &self,
        dir: &Path,
        tips: &[String],
        filter: &CommitFilter,
        query: &ChangesQuery,
        cancel: &CancelToken,
        each: &mut dyn FnMut(ChangesEvent) -> ControlFlow<()>,
    ) -> Result<ChangesRead, GitError> {
        check_text(&query.text)?;
        let specs = pathspecs(&filter.paths)?;
        // Which of a commit's changed lines hold the text is told here.
        let lines = Matcher::new(&query.text, query.case, query.regex)?;
        let mut ids = Vec::new();
        let structure = CommitFilter { text: None, ..filter.clone() };
        let mut more = false;
        let read = self.filter_commits(dir, tips, &structure, None, cancel, &mut |id| {
            if ids.len() == MAX_SEARCHED {
                more = true;
                return ControlFlow::Break(());
            }
            ids.push(id.to_string());
            ControlFlow::Continue(())
        })?;
        let mut state = ChangesRead { total: count(ids.len()), more, ..ChangesRead::default() };
        if read.stopped && !more {
            state.stopped = true;
            return Ok(state);
        }
        let _ = each(ChangesEvent::Progress(state));
        let needle = format!("{}{}", if query.regex { "-G" } else { "-S" }, query.text);
        for batch in ids.chunks(BATCH) {
            if cancel.is_cancelled() {
                state.stopped = true;
                break;
            }
            let mut args = vec![
                "log",
                "--no-walk=unsorted",
                "--no-decorate",
                "--no-notes",
                "--no-color",
                "--no-ext-diff",
                "--no-textconv",
                "--no-renames",
                "--src-prefix=a/",
                "--dst-prefix=b/",
                "-p",
                "-U0",
                "--format=%x00%H",
                &needle,
            ];
            if !query.case {
                args.push("-i");
            }
            args.push("--stdin");
            if !specs.is_empty() {
                args.push("--");
                args.extend(specs.iter().map(String::as_str));
            }
            let input = batch.iter().flat_map(|id| [id.as_bytes(), b"\n"]).flatten().copied().collect();
            let spec = self.read_spec(dir, &args).stdin(input).long().cancel(cancel);
            let mut patch = Patch::new(Some(&lines));
            let mut enough = false;
            let out = self.stream(spec, &mut |bytes| {
                patch.feed(bytes, &mut |hit| {
                    state.found += 1;
                    enough |= each(ChangesEvent::Hit(hit)).is_break();
                });
                if enough { ControlFlow::Break(()) } else { ControlFlow::Continue(()) }
            });
            match out {
                Ok(out) if out.stopped || out.success() => {}
                Ok(out) => return Err(out.failure()),
                Err(GitError::Cancelled { .. }) => {
                    state.stopped = true;
                    break;
                }
                Err(e) => return Err(e),
            }
            if !enough {
                patch.finish(&mut |hit| {
                    state.found += 1;
                    enough |= each(ChangesEvent::Hit(hit)).is_break();
                });
            }
            state.done += count(batch.len());
            if enough {
                state.stopped = true;
                break;
            }
            if each(ChangesEvent::Progress(state)).is_break() {
                state.stopped = true;
                break;
            }
        }
        Ok(state)
    }
}

fn count(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

/// Reads `log -p -U0 --format=%x00%H` as it arrives: each commit, and its changed lines that hold
/// the text (the first ones, without a test).
struct Patch<'a> {
    test: Option<&'a Matcher>,
    partial: Vec<u8>,
    hit: Option<ChangeHit>,
    /// Between `diff --git` and the first `@@`: the file's head.
    head: bool,
    old: String,
    path: String,
}

impl<'a> Patch<'a> {
    fn new(test: Option<&'a Matcher>) -> Patch<'a> {
        Patch { test, partial: Vec::new(), hit: None, head: false, old: String::new(), path: String::new() }
    }

    fn feed(&mut self, bytes: &[u8], found: &mut dyn FnMut(ChangeHit)) {
        for piece in bytes.split_inclusive(|b| *b == b'\n') {
            if piece.last() != Some(&b'\n') {
                self.partial.extend_from_slice(piece);
                continue;
            }
            let line = if self.partial.is_empty() {
                String::from_utf8_lossy(&piece[..piece.len() - 1]).into_owned()
            } else {
                self.partial.extend_from_slice(&piece[..piece.len() - 1]);
                let line = String::from_utf8_lossy(&self.partial).into_owned();
                self.partial.clear();
                line
            };
            self.line(line.trim_end_matches('\r'), found);
        }
    }

    fn finish(&mut self, found: &mut dyn FnMut(ChangeHit)) {
        if !self.partial.is_empty() {
            let line = String::from_utf8_lossy(&std::mem::take(&mut self.partial)).into_owned();
            self.line(&line, found);
        }
        if let Some(hit) = self.hit.take() {
            found(hit);
        }
    }

    fn line(&mut self, line: &str, found: &mut dyn FnMut(ChangeHit)) {
        if let Some(id) = line.strip_prefix('\0') {
            if let Some(hit) = self.hit.take() {
                found(hit);
            }
            let id = id.trim();
            if is_commit_id(id) {
                self.hit = Some(ChangeHit { id: id.to_string(), lines: Vec::new(), more: 0 });
            }
            self.head = false;
            return;
        }
        let Some(hit) = self.hit.as_mut() else { return };
        if line.starts_with("diff ") {
            self.head = true;
            self.old.clear();
            self.path.clear();
        } else if self.head {
            if let Some(old) = line.strip_prefix("--- ") {
                self.old = file_of(old, "a/");
            } else if let Some(new) = line.strip_prefix("+++ ") {
                self.path = file_of(new, "b/");
                if self.path.is_empty() {
                    self.path = self.old.clone();
                }
            } else if line.starts_with("@@") {
                self.head = false;
            }
        } else if let Some((added, text)) =
            line.strip_prefix('+').map(|t| (true, t)).or(line.strip_prefix('-').map(|t| (false, t)))
        {
            if self.test.is_some_and(|t| !t.holds(text)) {
                return;
            }
            if hit.lines.len() < HIT_LINES {
                hit.lines.push(ChangeLine { path: self.path.clone(), added, text: cut(text.trim_end(), HIT_LINE) });
            } else {
                hit.more += 1;
            }
        }
    }
}

/// The path of a `---` or `+++` line; empty for `/dev/null`.
fn file_of(text: &str, prefix: &str) -> String {
    let text = text.trim_end_matches('\t');
    let unquoted = text.strip_prefix('"').and_then(|t| t.strip_suffix('"')).unwrap_or(text);
    unquoted.strip_prefix(prefix).map(str::to_string).unwrap_or_default()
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
        git_ok(git, repo, &["commit", "-q", &format!("--author={who}"), &format!("--date=@{at} +0000"), "-m", message]);
        head(git, repo)
    }

    fn filtered(git: &Git, repo: &Path, tips: &[String], filter: &CommitFilter) -> (Vec<String>, FilterRead) {
        let mut ids = Vec::new();
        let read = git
            .filter_commits(
                repo,
                tips,
                filter,
                Some(DayBins { end: 1_700_000_000 + 3 * DAY, count: 3 }),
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
        let tmp = tempfile::tempdir().unwrap();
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

        // Authors by their keys (any of them), time, paths, merges; together.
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
        assert_eq!(ids(CommitFilter { paths: vec!["crates/pty/".into()], ..Default::default() }), sorted(vec![&a, &c]));
        assert_eq!(ids(CommitFilter { paths: vec!["**/*.svelte".into()], ..Default::default() }), [d.as_str()]);
        assert_eq!(ids(CommitFilter { merges: Merges::Only, ..Default::default() }), [e.as_str()]);
        assert_eq!(ids(CommitFilter { merges: Merges::Without, ..Default::default() }).len(), 5);
        let both = CommitFilter { authors: vec![kim.clone()], since, ..Default::default() };
        assert_eq!(ids(both), [c.as_str()]);

        // Each author's commits under the other conditions, the days' under those other than time.
        let (_, read) = filtered(&git, &repo, &tips, &CommitFilter { authors: vec![kim], since, ..Default::default() });
        let counts: Vec<(&str, u32)> = read.authors.iter().map(|a| (a.name.as_str(), a.count)).collect();
        assert_eq!(counts, [("Test", 2), ("Kim Lee", 1), ("Sam Reed", 1)]);
        assert_eq!((read.days, read.bar_days), (vec![1, 1, 0], 1), "Kim's commits by day, whatever the time");
        assert_eq!((read.matched, read.total), (1, 6));
        // Fewer bars than days of history: each holds as many days as the oldest commit needs.
        let bars = |end: i64, count: u32| {
            let kim = CommitFilter { authors: vec![author_key("", "kim@x.invalid")], ..Default::default() };
            let days = Some(DayBins { end, count });
            let read =
                git.filter_commits(&repo, &tips, &kim, days, &CancelToken::new(), &mut |_| ControlFlow::Continue(()));
            let read = read.unwrap();
            (read.days, read.bar_days)
        };
        assert_eq!(bars(1_700_000_000 + 3 * DAY, 2), (vec![1, 1], 2));
        assert_eq!(bars(1_700_000_000 + 3 * DAY, 1), (vec![2], 3));
        assert_eq!(bars(1_700_000_000 + 10 * DAY, 4), (vec![1, 1, 0, 0], 3), "the oldest bar holds the oldest day");
        let (_, read) =
            filtered(&git, &repo, &tips, &CommitFilter { paths: vec!["docs".into()], ..Default::default() });
        assert_eq!((read.matched, read.total), (1, 6), "the total counts every commit");

        // What git must not take.
        for bad in [
            CommitFilter { paths: vec!["../out".into()], ..Default::default() },
            CommitFilter { paths: vec![":(exclude)x".into()], ..Default::default() },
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
        let tmp = tempfile::tempdir().unwrap();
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

    #[test]
    fn changes_are_looked_into_batch_after_batch() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let [a, _, c, ..] = <[String; 5]>::try_from(history(&git, &repo)).unwrap();
        // The text taken away again: a change of its count too.
        let f =
            commit(&git, &repo, SAM, 1_700_000_000 + 3 * DAY, "crates/pty/src/c.rs", "let y = x;\n", "Drop the limit");
        let tips = vec![head(&git, &repo)];
        let search = |filter: &CommitFilter, query: &ChangesQuery| {
            let mut hits = Vec::new();
            let mut steps = Vec::new();
            let read = git
                .search_changes(&repo, &tips, filter, query, &CancelToken::new(), &mut |event| {
                    match event {
                        ChangesEvent::Progress(p) => steps.push(p.done),
                        ChangesEvent::Hit(hit) => hits.push(hit),
                    }
                    ControlFlow::Continue(())
                })
                .unwrap();
            (hits, steps, read)
        };
        let all = |query: &ChangesQuery, token: &CancelToken| {
            git.search_changes(&repo, &tips, &CommitFilter::default(), query, token, &mut |_| ControlFlow::Continue(()))
        };
        let clamp = ChangesQuery { text: "clamp(".into(), case: false, regex: false };
        let (hits, steps, read) = search(&CommitFilter::default(), &clamp);
        let ids: Vec<&str> = hits.iter().map(|h| h.id.as_str()).collect();
        assert_eq!(ids, [f.as_str(), c.as_str()], "newest first");
        assert_eq!((read.found, read.done, read.total, read.stopped), (2, 7, 7, false));
        assert_eq!(steps, [0, 7]);
        let line = &hits[1].lines[0];
        assert_eq!(
            (line.path.as_str(), line.added, line.text.as_str()),
            ("crates/pty/src/c.rs", true, "let y = x.clamp(1, 9);")
        );
        assert!(!hits[0].lines[0].added, "taken away");

        // The other conditions, a pattern, the case.
        let kim = CommitFilter { authors: vec![author_key("", "kim@x.invalid")], ..Default::default() };
        let (hits, _, read) = search(&kim, &clamp);
        assert_eq!((hits.len(), read.total), (1, 2));
        let (hits, ..) = search(&CommitFilter { paths: vec!["docs".into()], ..Default::default() }, &clamp);
        assert!(hits.is_empty());
        let pattern = ChangesQuery { text: "x = [0-9]".into(), case: false, regex: true };
        let (hits, ..) = search(&CommitFilter::default(), &pattern);
        assert_eq!(hits.iter().map(|h| h.id.as_str()).collect::<Vec<_>>(), [a.as_str()]);
        let cased = ChangesQuery { text: "CLAMP(".into(), case: true, regex: false };
        assert!(search(&CommitFilter::default(), &cased).0.is_empty());
        let bad = ChangesQuery { text: "(".into(), case: false, regex: true };
        assert!(all(&bad, &CancelToken::new()).is_err(), "not a pattern");

        // A token ends it.
        let token = CancelToken::new();
        token.cancel();
        assert!(all(&clamp, &token).unwrap().stopped);
    }

    #[test]
    fn a_patch_survives_any_split_and_names_its_files() {
        let (a, b) = ("a".repeat(40), "b".repeat(40));
        let raw = format!(
            "\0{a}\n\ndiff --git a/x.rs b/x.rs\n--- a/x.rs\n+++ b/x.rs\n@@ -1 +1 @@\n-old clamp\n+new clamp\n+++ clamp too\n\0{b}\n\ndiff --git a/gone.rs b/gone.rs\n--- a/gone.rs\n+++ /dev/null\n@@ -1 +0,0 @@\n-clamp(\n"
        );
        let test = Matcher::new("CLAMP", false, false).unwrap();
        for size in [1, 3, 1000] {
            let mut patch = Patch::new(Some(&test));
            let mut hits = Vec::new();
            for chunk in raw.as_bytes().chunks(size) {
                patch.feed(chunk, &mut |h| hits.push(h));
            }
            patch.finish(&mut |h| hits.push(h));
            assert_eq!(hits.len(), 2, "{size}");
            assert_eq!(hits[0].id, a);
            let texts: Vec<(&str, bool, &str)> =
                hits[0].lines.iter().map(|l| (l.path.as_str(), l.added, l.text.as_str())).collect();
            assert_eq!(
                texts,
                [("x.rs", false, "old clamp"), ("x.rs", true, "new clamp"), ("x.rs", true, "++ clamp too")]
            );
            assert_eq!((hits[1].lines[0].path.as_str(), hits[1].lines[0].added), ("gone.rs", false));
        }
    }
}
