//! Lines of a diff, staged, unstaged or taken back (docs/design/redesign/git.md 6.8).
//!
//! What the user saw is named by the diff's `rev`; anything else is [`LinesError::Stale`]. Lines go
//! to git as a patch over the bytes git itself compared, so line ends and encodings pass as they
//! are. Taking lines back does not go through git: with `core.autocrlf` it would rewrite the line
//! ends of the whole file. The file's bytes are edited instead, and only where every line of the
//! diff is the line of the file it stands for.

use std::collections::BTreeSet;

use crate::checkout::Checkout;
use crate::diff::{FileDiff, Hunk, Line, LineKind, Source, What, quoted};
use crate::run::{Git, GitError, WriteRun};

/// Lines of a diff: numbers of removed lines (old side) and of added lines (new side).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Picks {
    pub old: BTreeSet<u32>,
    pub new: BTreeSet<u32>,
}

impl Picks {
    fn has(&self, line: &Line) -> bool {
        match line.kind {
            LineKind::Context => false,
            LineKind::Removed => line.old.is_some_and(|n| self.old.contains(&n)),
            LineKind::Added => line.new.is_some_and(|n| self.new.contains(&n)),
        }
    }

    fn len(&self) -> usize {
        self.old.len() + self.new.len()
    }
}

#[derive(Debug, thiserror::Error)]
pub enum LinesError {
    /// The diff is another one now.
    #[error("the file changed meanwhile")]
    Stale,
    /// The file's bytes are not the ones git compares (a content filter, an encoding).
    #[error("git converts this file")]
    Filtered,
    /// There are no lines to pick from.
    #[error("not lines of a text")]
    NotText,
    #[error(transparent)]
    Git(#[from] GitError),
}

/// Lines around each change of a patch.
const CONTEXT: u32 = 3;

/// A line of a patch that is put together.
struct Out<'a> {
    kind: LineKind,
    text: &'a [u8],
    no_newline: bool,
}

/// Which side of a patch is what is there now; the other one is what comes of it.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Base {
    Old,
    New,
}

/// The lines of a hunk, each removed one before the added one that took its place: what is picked
/// of a run of changes then stays where it belongs in the rest of it.
fn paired(hunk: &Hunk) -> Vec<&Line> {
    let mut out: Vec<&Line> = Vec::with_capacity(hunk.lines.len());
    let mut lines = hunk.lines.as_slice();
    while let Some(first) = lines.first() {
        let run = |lines: &[Line], kind: LineKind| lines.iter().take_while(|l| l.kind == kind).count();
        let removed = run(lines, LineKind::Removed);
        let added = run(&lines[removed..], LineKind::Added);
        if removed + added == 0 {
            out.push(first);
            lines = &lines[1..];
            continue;
        }
        let (old, new) = lines[..removed + added].split_at(removed);
        for n in 0..removed.max(added) {
            out.extend(old.get(n));
            out.extend(new.get(n));
        }
        lines = &lines[removed + added..];
    }
    out
}

/// The hunk with the picked lines only. A line that is not picked stays as it is on the base's
/// side: there it becomes context, on the other side it is left out.
fn picked<'a>(hunk: &'a Hunk, picks: &Picks, base: Base) -> Vec<Out<'a>> {
    let mut lines: Vec<Out<'_>> = Vec::with_capacity(hunk.lines.len());
    for l in paired(hunk) {
        let of_base = match l.kind {
            LineKind::Context => true,
            LineKind::Removed => base == Base::Old,
            LineKind::Added => base == Base::New,
        };
        let kind = if picks.has(l) { l.kind } else { LineKind::Context };
        if kind != LineKind::Context || of_base {
            lines.push(Out { kind, text: &l.text, no_newline: l.no_newline });
        }
    }
    ended(lines, base)
}

/// Every line but the last has a line feed on the side that comes of it.
fn ended(lines: Vec<Out<'_>>, base: Base) -> Vec<Out<'_>> {
    let gone = if base == Base::Old { LineKind::Removed } else { LineKind::Added };
    let last = lines.iter().rposition(|l| l.kind != gone);
    let mut out = Vec::with_capacity(lines.len());
    for (at, mut l) in lines.into_iter().enumerate() {
        let follows = last.is_some_and(|last| at < last);
        if !l.no_newline || !follows || l.kind == gone {
            out.push(l);
        } else if l.kind == LineKind::Context {
            // The same line, without and with one.
            let (text, old_bare) = (l.text, base == Base::Old);
            out.push(Out { kind: LineKind::Removed, text, no_newline: old_bare });
            out.push(Out { kind: LineKind::Added, text, no_newline: !old_bare });
        } else {
            l.no_newline = false;
            out.push(l);
        }
    }
    out
}

/// `12,3`: a position before `count` lines as a hunk names it.
fn range(before: i64, count: usize) -> String {
    let start = if count > 0 { before + 1 } else { before };
    format!("{start},{count}")
}

/// The header of a patch of one file, which is (or comes to be, or goes) at `path`.
fn header(diff: &FileDiff, path: &str, whole: bool) -> Vec<u8> {
    let (old, new) = (quoted("a/", path), quoted("b/", path));
    let mut out = format!("diff --git {old} {new}\n");
    let (made, gone) = (diff.old_mode.is_none() && diff.new_mode.is_some(), diff.new_mode.is_none());
    match (&diff.old_mode, &diff.new_mode) {
        (None, Some(mode)) if whole => out.push_str(&format!("new file mode {mode}\n")),
        (Some(mode), None) if whole => out.push_str(&format!("deleted file mode {mode}\n")),
        _ => {}
    }
    let side = |there: bool, name: &str| if there { name.to_string() } else { "/dev/null".to_string() };
    out.push_str(&format!("--- {}\n", side(!(whole && made), &old)));
    out.push_str(&format!("+++ {}\n", side(!(whole && gone && diff.old_mode.is_some()), &new)));
    out.into_bytes()
}

/// The patch of the picked lines, or `None` when the diff holds none of them.
fn patch(diff: &FileDiff, path: &str, picks: &Picks, base: Base) -> Result<Option<Vec<u8>>, LinesError> {
    if diff.what != What::Text {
        return Err(LinesError::NotText);
    }
    // A file that became a link, or the other way round, is two changes.
    let kind = |mode: &Option<String>| mode.as_deref().map(|m| m.chars().take(3).collect::<String>());
    if let (Some(old), Some(new)) = (kind(&diff.old_mode), kind(&diff.new_mode))
        && old != new
    {
        return Err(LinesError::NotText);
    }
    // The last hunk of a cut diff is not whole.
    let hunks = &diff.hunks[..diff.hunks.len() - usize::from(diff.truncated && !diff.hunks.is_empty())];
    let named: usize = hunks.iter().flat_map(|h| &h.lines).filter(|l| picks.has(l)).count();
    if named != picks.len() {
        return Err(LinesError::Stale);
    }
    if named == 0 {
        return Ok(None);
    }
    // The base's side of a file that comes or goes is what git has of it; that the other one has
    // none of it can only be said when nothing of it is left.
    let whole = match base {
        Base::Old => diff.old_mode.is_none() || all_picked(diff, picks),
        Base::New => diff.new_mode.is_none() || all_picked(diff, picks),
    };
    let mut out = header(diff, path, whole);
    // How far what comes after is moved on the other side.
    let mut moved: i64 = 0;
    for hunk in hunks {
        if !hunk.lines.iter().any(|l| picks.has(l)) {
            continue;
        }
        let count = |lines: &[Out<'_>], not: LineKind| lines.iter().filter(|l| l.kind != not).count();
        let lines = picked(hunk, picks, base);
        let (old, new) = (count(&lines, LineKind::Added), count(&lines, LineKind::Removed));
        let (old_at, new_at) = match base {
            Base::Old => {
                let before = i64::from(hunk.old_start) - i64::from(old > 0);
                (before, before + moved)
            }
            Base::New => {
                let before = i64::from(hunk.new_start) - i64::from(new > 0);
                (before - moved, before)
            }
        };
        moved += new as i64 - old as i64;
        out.extend_from_slice(format!("@@ -{} +{} @@\n", range(old_at, old), range(new_at, new)).as_bytes());
        for l in &lines {
            out.push(match l.kind {
                LineKind::Context => b' ',
                LineKind::Removed => b'-',
                LineKind::Added => b'+',
            });
            out.extend_from_slice(l.text);
            out.push(b'\n');
            if l.no_newline {
                out.extend_from_slice(b"\\ No newline at end of file\n");
            }
        }
    }
    Ok(Some(out))
}

fn all_picked(diff: &FileDiff, picks: &Picks) -> bool {
    let changed = |l: &&Line| l.kind != LineKind::Context;
    !diff.truncated && diff.hunks.iter().flat_map(|h| &h.lines).filter(changed).all(|l| picks.has(l))
}

/// The patch that stages the picked lines of an index-to-work-tree diff.
pub fn staged_patch(diff: &FileDiff, path: &str, picks: &Picks) -> Result<Option<Vec<u8>>, LinesError> {
    patch(diff, path, picks, Base::Old)
}

/// The patch that, applied in reverse, unstages the picked lines of a HEAD-to-index diff.
pub fn reverse_patch(diff: &FileDiff, path: &str, picks: &Picks) -> Result<Option<Vec<u8>>, LinesError> {
    patch(diff, path, picks, Base::New)
}

/// The file's bytes without the picked changes: added lines go, removed ones come back with the
/// line end of the file. `returns`: what a line feed is in an empty file.
pub fn revert_lines(work: &[u8], diff: &FileDiff, picks: &Picks, returns: bool) -> Result<Vec<u8>, LinesError> {
    if diff.what != What::Text {
        return Err(LinesError::NotText);
    }
    if diff.truncated {
        return Err(GitError::TooMuchOutput("diff".into()).into());
    }
    let lines: Vec<&[u8]> = work.split_inclusive(|b| *b == b'\n').collect();
    let mut named = 0;
    // A line and whether it ends the file without a line feed.
    let mut out: Vec<(Vec<u8>, bool)> = Vec::with_capacity(lines.len());
    let bare = |raw: &[u8]| raw.strip_suffix(b"\n").map_or((raw.to_vec(), true), |l| (l.to_vec(), false));
    // Git compares the file without the carriage returns its lines have.
    let mut converted: Option<bool> = None;
    let mut restored: Vec<usize> = Vec::new();
    let mut at = 0usize;
    for hunk in &diff.hunks {
        let here = hunk.lines.iter().filter(|l| l.kind != LineKind::Removed).count();
        let before = (hunk.new_start as usize).saturating_sub(usize::from(here > 0));
        if before < at || before + here > lines.len() {
            return Err(LinesError::Stale);
        }
        out.extend(lines[at..before].iter().map(|l| bare(l)));
        at = before;
        for l in paired(hunk) {
            named += usize::from(picks.has(l));
            if l.kind == LineKind::Removed {
                if picks.has(l) {
                    restored.push(out.len());
                    out.push((l.text.clone(), l.no_newline));
                }
                continue;
            }
            let (raw, no_newline) = bare(lines[at]);
            at += 1;
            let converts = match raw.strip_suffix(b"\r") {
                _ if raw == l.text => false,
                Some(raw) if raw == l.text => true,
                _ => return Err(LinesError::Filtered),
            };
            if no_newline != l.no_newline {
                return Err(LinesError::Filtered);
            }
            if !no_newline {
                converted = Some(converted.unwrap_or(false) || converts);
            }
            if !picks.has(l) {
                out.push((raw, no_newline));
            }
        }
    }
    if named != picks.len() {
        return Err(LinesError::Stale);
    }
    out.extend(lines[at..].iter().map(|l| bare(l)));
    let returns = converted.unwrap_or(returns);
    for at in restored {
        let (text, _) = &mut out[at];
        if returns && !text.ends_with(b"\r") {
            text.push(b'\r');
        }
    }
    let last = out.len().saturating_sub(1);
    let mut bytes = Vec::with_capacity(work.len());
    for (at, (mut text, no_newline)) in out.into_iter().enumerate() {
        if at == last && no_newline {
            // Without a line feed there is no carriage return either.
            if returns && text.ends_with(b"\r") {
                text.pop();
            }
            bytes.extend_from_slice(&text);
        } else {
            bytes.extend_from_slice(&text);
            if no_newline && returns && !text.ends_with(b"\r") {
                bytes.push(b'\r');
            }
            bytes.push(b'\n');
        }
    }
    Ok(bytes)
}

impl Git {
    /// The diff lines are picked from: the work tree against the index, or all of a file git does
    /// not track, which is also what the work tree against HEAD shows of it. A file that was shown
    /// as untracked and is in the index now is another diff.
    fn unstaged<'a>(&self, checkout: &Checkout, source: &Source<'a>) -> Result<Source<'a>, LinesError> {
        let top = &checkout.roots.top_level;
        match source {
            Source::Work { path, .. } if self.is_untracked(top, path)? => Ok(Source::Untracked { path }),
            Source::Work { path, from } | Source::Unstaged { path, from } => Ok(Source::Unstaged { path, from: *from }),
            Source::Untracked { path } if self.is_untracked(top, path)? => Ok(Source::Untracked { path }),
            Source::Untracked { .. } => Err(LinesError::Stale),
            _ => Err(LinesError::NotText),
        }
    }

    /// The diff the user saw.
    fn seen(&self, checkout: &Checkout, source: &Source<'_>, rev: &str) -> Result<FileDiff, LinesError> {
        let diff = self.diff(checkout, source, CONTEXT)?;
        if diff.rev != rev { Err(LinesError::Stale) } else { Ok(diff) }
    }

    fn apply(&self, checkout: &Checkout, patch: &[u8], reverse: bool, run: &WriteRun<'_>) -> Result<(), LinesError> {
        let mut args = vec!["-c", "apply.ignoreWhitespace=no", "apply", "--cached", "--whitespace=nowarn"];
        if reverse {
            args.push("--reverse");
        }
        args.push("-");
        match self.write_locked(&checkout.roots.top_level, &args, Some(patch), run) {
            Ok(_) => Ok(()),
            // Somebody else wrote the index since.
            Err(GitError::Failed { stderr, .. }) if stderr.contains("does not apply") => Err(LinesError::Stale),
            Err(e) => Err(e.into()),
        }
    }

    /// Stages lines of a file's changes.
    pub fn stage_lines(
        &self,
        checkout: &Checkout,
        source: &Source<'_>,
        rev: &str,
        picks: &Picks,
        run: &WriteRun<'_>,
    ) -> Result<(), LinesError> {
        let source = self.unstaged(checkout, source)?;
        let (top, path) = (&checkout.roots.top_level, source.path());
        let diff = self.seen(checkout, &source, rev)?;
        if let Source::Untracked { .. } = source {
            return self.stage_untracked(checkout, path, &diff, picks, run);
        }
        if diff.new_mode.is_none() && diff.old_mode.is_some() && all_picked(&diff, picks) && diff.what == What::Text {
            return Ok(self.stage_removed(top, &[path.to_string()], run)?);
        }
        match staged_patch(&diff, path, picks)? {
            Some(patch) => self.apply(checkout, &patch, false, run),
            None => Err(LinesError::Stale),
        }
    }

    /// A file git does not know: it is marked as one to come, and git says what it would stage of
    /// it (with the repository's line ends).
    fn stage_untracked(
        &self,
        checkout: &Checkout,
        path: &str,
        shown: &FileDiff,
        picks: &Picks,
        run: &WriteRun<'_>,
    ) -> Result<(), LinesError> {
        // What is picked is in what was shown.
        staged_patch(shown, path, picks)?.ok_or(LinesError::Stale)?;
        let top = &checkout.roots.top_level;
        self.intend_to_add(top, path, run)?;
        let staged = || -> Result<(), LinesError> {
            let diff = self.diff(checkout, &Source::Unstaged { path, from: None }, CONTEXT)?;
            let patch = staged_patch(&diff, path, picks)?.ok_or(LinesError::Stale)?;
            self.apply(checkout, &patch, false, run)
        };
        let done = staged();
        if done.is_err() {
            self.forget(top, &[path.to_string()], run)?;
        }
        done
    }

    /// Unstages lines of what is staged of a file.
    pub fn unstage_lines(
        &self,
        checkout: &Checkout,
        source: &Source<'_>,
        rev: &str,
        picks: &Picks,
        run: &WriteRun<'_>,
    ) -> Result<(), LinesError> {
        let Source::Staged { path, .. } = source else { return Err(LinesError::NotText) };
        let diff = self.seen(checkout, source, rev)?;
        let made = diff.old_mode.is_none() && diff.new_mode.is_some();
        if made && diff.what == What::Text && all_picked(&diff, picks) {
            return Ok(self.unstage(&checkout.roots.top_level, &[(*path).to_string()], run)?);
        }
        match reverse_patch(&diff, path, picks)? {
            Some(patch) => self.apply(checkout, &patch, true, run),
            None => Err(LinesError::Stale),
        }
    }

    /// What a file's bytes are without some of its changes. `work` is what it holds now (nothing
    /// when it is not there); it must hold that still when the result is written.
    pub fn without_lines(
        &self,
        checkout: &Checkout,
        source: &Source<'_>,
        rev: &str,
        picks: &Picks,
        work: &[u8],
    ) -> Result<Vec<u8>, LinesError> {
        let source = self.unstaged(checkout, source)?;
        let attributes =
            self.attributes(checkout, source.path(), &["filter", "working-tree-encoding", "text", "eol"])?;
        let of = |name: &str| attributes.iter().find(|(n, _)| n == name).map_or("unspecified", |(_, v)| v.as_str());
        let free = |name: &str| matches!(of(name), "unspecified" | "unset");
        if !free("filter") || !free("working-tree-encoding") {
            return Err(LinesError::Filtered);
        }
        let diff = self.seen(checkout, &source, rev)?;
        let automatic = checkout.config.get("core.autocrlf").is_some_and(|v| v.eq_ignore_ascii_case("true"));
        let returns = match (of("eol"), of("text")) {
            ("crlf", _) => true,
            ("lf", _) | (_, "unset") => false,
            _ => automatic,
        };
        revert_lines(work, &diff, picks, returns)
    }

    /// The values of some attributes of a file.
    pub(crate) fn attributes(
        &self,
        checkout: &Checkout,
        path: &str,
        names: &[&str],
    ) -> Result<Vec<(String, String)>, GitError> {
        let mut args = vec!["check-attr", "-z"];
        args.extend(names);
        args.extend(["--", path]);
        let out = self.read(&checkout.roots.top_level, &args)?;
        let fields: Vec<String> = out.split(|b| *b == 0).map(|f| String::from_utf8_lossy(f).into_owned()).collect();
        Ok(fields.chunks(3).filter(|c| c.len() == 3).map(|c| (c[1].clone(), c[2].clone())).collect())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::path::{Path, PathBuf};

    use super::*;
    use crate::testing::{commit_all, git, git_ok, go, init_repo};

    /// Numbers that only look random, the same in every run.
    struct Dice(u64);

    impl Dice {
        fn roll(&mut self, sides: u64) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0 % sides
        }
    }

    struct Bench {
        _tmp: tempfile::TempDir,
        git: Git,
        repo: PathBuf,
    }

    impl Bench {
        fn new() -> Option<Bench> {
            let git = git()?;
            let tmp = tempfile::tempdir().unwrap();
            let repo = init_repo(&git, &tmp.path().join("repo"));
            Some(Bench { _tmp: tmp, git, repo })
        }

        fn write(&self, name: &str, bytes: &[u8]) {
            std::fs::write(self.repo.join(name), bytes).unwrap();
        }

        fn work(&self, name: &str) -> Vec<u8> {
            std::fs::read(self.repo.join(name)).unwrap_or_default()
        }

        fn index(&self, name: &str) -> Vec<u8> {
            let out =
                self.git.run(&self.repo, &["cat-file", "blob", &format!(":0:{name}")], crate::Kind::Read).unwrap();
            out.stdout
        }

        fn checkout(&self) -> std::sync::Arc<Checkout> {
            self.git.checkout(&self.repo).unwrap()
        }

        fn diff(&self, source: &Source<'_>) -> FileDiff {
            self.git.diff(&self.checkout(), source, CONTEXT).unwrap()
        }

        fn stage(&self, source: &Source<'_>, picks: &Picks) -> Result<(), LinesError> {
            let rev = self.diff(source).rev;
            self.git.stage_lines(&self.checkout(), source, &rev, picks, &go().run())
        }

        fn unstage(&self, name: &str, picks: &Picks) -> Result<(), LinesError> {
            let source = Source::Staged { path: name, from: None };
            let rev = self.diff(&source).rev;
            self.git.unstage_lines(&self.checkout(), &source, &rev, picks, &go().run())
        }

        fn discard(&self, source: &Source<'_>, picks: &Picks) -> Result<(), LinesError> {
            let rev = self.diff(source).rev;
            let work = self.work(source.path());
            let bytes = self.git.without_lines(&self.checkout(), source, &rev, picks, &work)?;
            std::fs::write(self.repo.join(source.path()), bytes).unwrap();
            Ok(())
        }

        fn base(&self, name: &str, bytes: &[u8]) {
            self.write(name, bytes);
            commit_all(&self.git, &self.repo, "base");
        }
    }

    fn changed(diff: &FileDiff) -> Vec<Line> {
        diff.hunks.iter().flat_map(|h| h.lines.clone()).filter(|l| l.kind != LineKind::Context).collect()
    }

    fn picks<'a>(lines: impl IntoIterator<Item = &'a Line>) -> Picks {
        let mut out = Picks::default();
        for l in lines {
            match l.kind {
                LineKind::Removed => out.old.insert(l.old.unwrap()),
                LineKind::Added => out.new.insert(l.new.unwrap()),
                LineKind::Context => false,
            };
        }
        out
    }

    fn pick(old: &[u32], new: &[u32]) -> Picks {
        Picks { old: old.iter().copied().collect(), new: new.iter().copied().collect() }
    }

    const F: Source<'static> = Source::Unstaged { path: "f.txt", from: None };

    #[test]
    fn some_lines_are_staged_and_the_rest_stays() {
        let Some(b) = Bench::new() else { return };
        b.base("f.txt", b"1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12\n13\n14\n15\n");
        b.write("f.txt", b"1\nTWO\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12\nNEW\n13\n15\n");
        // The replaced line without its counterpart, and one of two changes at the end.
        b.stage(&F, &pick(&[], &[2, 13])).unwrap();
        assert_eq!(b.index("f.txt"), b"1\n2\nTWO\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12\nNEW\n13\n14\n15\n");
        b.stage(&F, &pick(&[2], &[])).unwrap();
        assert_eq!(b.index("f.txt"), b"1\nTWO\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12\nNEW\n13\n14\n15\n");
        b.unstage("f.txt", &pick(&[], &[13])).unwrap();
        assert_eq!(b.index("f.txt"), b"1\nTWO\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12\n13\n14\n15\n");
        b.unstage("f.txt", &pick(&[2], &[2])).unwrap();
        assert_eq!(b.index("f.txt"), b"1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12\n13\n14\n15\n");
        // What was not in the diff, or is another diff now, changes nothing.
        assert!(matches!(b.stage(&F, &pick(&[9], &[])), Err(LinesError::Stale)));
        assert!(matches!(b.stage(&F, &Picks::default()), Err(LinesError::Stale)));
        let old = b.diff(&F).rev;
        b.write("f.txt", b"1\nTWO!\n3\n");
        let stale = b.git.stage_lines(&b.checkout(), &F, &old, &pick(&[2], &[2]), &go().run());
        assert!(matches!(stale, Err(LinesError::Stale)));
        for source in [Source::Commit { id: &old, path: "f.txt", from: None }, Source::Conflict { path: "f.txt" }] {
            let refused = b.git.stage_lines(&b.checkout(), &source, &old, &pick(&[2], &[]), &go().run());
            assert!(matches!(refused, Err(LinesError::NotText)));
        }
    }

    #[test]
    fn the_end_of_a_file_without_a_line_feed() {
        let Some(b) = Bench::new() else { return };
        // A line is added after one without a line feed: the line before gets one.
        b.base("f.txt", b"a\nb");
        b.write("f.txt", b"a\nb\nc\nd");
        b.stage(&F, &pick(&[], &[3])).unwrap();
        assert_eq!(b.index("f.txt"), b"a\nb\nc\n");
        git_ok(&b.git, &b.repo, &["reset", "-q"]);
        b.stage(&F, &pick(&[2], &[2])).unwrap();
        assert_eq!(b.index("f.txt"), b"a\nb\n");
        b.stage(&F, &pick(&[], &[4])).unwrap();
        assert_eq!(b.index("f.txt"), b"a\nb\nd");
        // Back: what HEAD has no line feed after keeps its own only as the last line.
        b.unstage("f.txt", &pick(&[2], &[])).unwrap();
        assert_eq!(b.index("f.txt"), b"a\nb\nb\nd");
        git_ok(&b.git, &b.repo, &["add", "-A"]);
        b.unstage("f.txt", &pick(&[], &[3])).unwrap();
        assert_eq!(b.index("f.txt"), b"a\nb\nd");
        // And taken back in the file itself.
        b.discard(&Source::Unstaged { path: "f.txt", from: None }, &pick(&[], &[3])).unwrap();
        assert_eq!(b.work("f.txt"), b"a\nb\nd");
        git_ok(&b.git, &b.repo, &["reset", "-q"]);
        b.discard(&F, &pick(&[2], &[2, 3])).unwrap();
        assert_eq!(b.work("f.txt"), b"a\nb");
    }

    #[test]
    fn new_and_deleted_files_are_staged_line_by_line() {
        let Some(b) = Bench::new() else { return };
        new_and_deleted(&b, "new x.txt");
        // Such a name cannot be there on Windows.
        if !cfg!(windows) {
            new_and_deleted(&b, "new \"x\" \\.txt");
        }
    }

    fn new_and_deleted(b: &Bench, name: &str) {
        b.write(name, b"1\n2\n3\n");
        let new = Source::Untracked { path: name };
        b.stage(&new, &pick(&[], &[2])).unwrap();
        assert_eq!(b.index(name), b"2\n");
        b.unstage(name, &pick(&[], &[1])).unwrap();
        assert!(b.git.status(&b.repo).unwrap().untracked.contains(&name.to_string()), "nothing of it is left");
        // A refusal leaves it untracked.
        let rev = b.diff(&new).rev;
        let stale = b.git.stage_lines(&b.checkout(), &new, &rev, &pick(&[], &[9]), &go().run());
        assert!(matches!(stale, Err(LinesError::Stale)));
        assert!(b.git.status(&b.repo).unwrap().untracked.contains(&name.to_string()));
        b.stage(&new, &pick(&[], &[1, 2, 3])).unwrap();
        b.unstage(name, &pick(&[], &[1, 3])).unwrap();
        assert_eq!(b.index(name), b"2\n");

        commit_all(&b.git, &b.repo, "with it");
        std::fs::remove_file(b.repo.join(name)).unwrap();
        let gone = Source::Unstaged { path: name, from: None };
        b.stage(&gone, &pick(&[1, 3], &[])).unwrap();
        assert_eq!(b.index(name), b"2\n");
        b.stage(&gone, &pick(&[1], &[])).unwrap();
        assert!(b.git.index_entries(&b.repo, &[name.to_string()]).unwrap().is_empty(), "staged as deleted");
        b.unstage(name, &pick(&[2], &[])).unwrap();
        assert_eq!(b.index(name), b"2\n");
        // Lines of a deleted file come back in a new one.
        git_ok(&b.git, &b.repo, &["reset", "-q"]);
        b.discard(&gone, &pick(&[2], &[])).unwrap();
        assert_eq!(b.work(name), b"2\n");
    }

    #[test]
    fn a_new_file_shown_against_head_is_picked_from_as_untracked() {
        let Some(b) = Bench::new() else { return };
        b.write("new.txt", b"1\n2\n3\n");
        // The work tree against HEAD shows a file git does not track all added: those are the lines.
        let work = Source::Work { path: "new.txt", from: None };
        b.stage(&work, &pick(&[], &[2])).unwrap();
        assert_eq!(b.index("new.txt"), b"2\n");
        git_ok(&b.git, &b.repo, &["rm", "-q", "-f", "--cached", "new.txt"]);
        b.discard(&work, &pick(&[], &[1])).unwrap();
        assert_eq!(b.work("new.txt"), b"2\n3\n");
    }

    #[test]
    fn a_file_shown_as_untracked_that_is_staged_now_is_left_alone() {
        let Some(b) = Bench::new() else { return };
        b.write("new.txt", b"1\n2\n");
        let new = Source::Untracked { path: "new.txt" };
        // Staged meanwhile, then changed in the work tree: a view that still asks for it as untracked
        // reads it all added.
        git_ok(&b.git, &b.repo, &["add", "new.txt"]);
        b.write("new.txt", b"1\n2\n3\n");
        let rev = b.diff(&new).rev;
        let picks = pick(&[], &[3]);
        let stale = b.git.stage_lines(&b.checkout(), &new, &rev, &picks, &go().run());
        assert!(matches!(stale, Err(LinesError::Stale)));
        let work = b.work("new.txt");
        let refused = b.git.without_lines(&b.checkout(), &new, &rev, &picks, &work);
        assert!(matches!(refused, Err(LinesError::Stale)));
        // The index keeps what was staged: nothing was taken out of it.
        assert_eq!(b.index("new.txt"), b"1\n2\n");
        assert!(!b.git.status(&b.repo).unwrap().untracked.contains(&"new.txt".to_string()));
        // Committed, it is no file to come either.
        commit_all(&b.git, &b.repo, "with it");
        let rev = b.diff(&new).rev;
        let stale = b.git.stage_lines(&b.checkout(), &new, &rev, &pick(&[], &[1]), &go().run());
        assert!(matches!(stale, Err(LinesError::Stale)));
        assert!(b.git.index_entries(&b.repo, &["new.txt".to_string()]).unwrap().len() == 1);
    }

    #[test]
    fn what_has_no_lines_is_refused() {
        let Some(b) = Bench::new() else { return };
        b.base("f.txt", &[0u8, 1, 2]);
        b.write("f.txt", &[0u8, 1, 3]);
        assert!(matches!(b.stage(&F, &pick(&[1], &[])), Err(LinesError::NotText)));
        assert!(matches!(b.discard(&F, &pick(&[1], &[])), Err(LinesError::NotText)));
        // UTF-16 is none for git either.
        let utf16: Vec<u8> = "a\nb\n".encode_utf16().flat_map(u16::to_le_bytes).collect();
        b.write("f.txt", &utf16);
        assert!(matches!(b.stage(&F, &pick(&[], &[1])), Err(LinesError::NotText)));
    }

    #[test]
    fn a_file_git_converts_is_staged_by_git_and_taken_back_by_nobody() {
        let Some(b) = Bench::new() else { return };
        std::fs::write(b.repo.join(".gitattributes"), "f.txt working-tree-encoding=UTF-16LE-BOM text\n").unwrap();
        let utf16 = |text: &str| -> Vec<u8> {
            [0xff, 0xfe].into_iter().chain(text.encode_utf16().flat_map(u16::to_le_bytes)).collect()
        };
        b.base("f.txt", &utf16("a\nb\n"));
        b.write("f.txt", &utf16("a\nB\nc\n"));
        b.stage(&F, &pick(&[], &[3])).unwrap();
        assert_eq!(b.index("f.txt"), b"a\nb\nc\n");
        assert!(matches!(b.discard(&F, &pick(&[2], &[2])), Err(LinesError::Filtered)));
        // A filter that nobody set up here counts as well.
        std::fs::write(b.repo.join(".gitattributes"), "f.txt filter=x\n").unwrap();
        b.write("f.txt", b"plain\n");
        assert!(matches!(b.discard(&F, &pick(&[], &[1])), Err(LinesError::Filtered)));
    }

    #[test]
    fn windows_line_ends_stay_as_they_are() {
        let Some(b) = Bench::new() else { return };
        git_ok(&b.git, &b.repo, &["config", "core.autocrlf", "true"]);
        b.base("f.txt", b"1\r\n2\r\n3\r\n4\r\n");
        assert_eq!(b.index("f.txt"), b"1\n2\n3\n4\n");
        b.write("f.txt", b"1\r\nTWO\r\n4\r\nnew\r\n");
        b.stage(&F, &pick(&[2], &[2])).unwrap();
        assert_eq!(b.index("f.txt"), b"1\nTWO\n3\n4\n");
        b.discard(&F, &pick(&[3], &[])).unwrap();
        assert_eq!(b.work("f.txt"), b"1\r\nTWO\r\n3\r\n4\r\nnew\r\n");
        b.discard(&F, &pick(&[], &[5])).unwrap();
        assert_eq!(b.work("f.txt"), b"1\r\nTWO\r\n3\r\n4\r\n");
        // An empty file takes the line ends the settings name.
        git_ok(&b.git, &b.repo, &["reset", "-q", "--hard"]);
        b.write("f.txt", b"");
        b.discard(&F, &pick(&[2], &[])).unwrap();
        assert_eq!(b.work("f.txt"), b"2\r\n");
        // In a repository that keeps them, they are part of the line.
        git_ok(&b.git, &b.repo, &["config", "core.autocrlf", "false"]);
        b.base("f.txt", b"1\r\n2\r\n3\n");
        b.write("f.txt", b"1\r\n3\n4\r\n");
        b.discard(&F, &pick(&[2], &[])).unwrap();
        assert_eq!(b.work("f.txt"), b"1\r\n2\r\n3\n4\r\n");
        b.stage(&F, &pick(&[], &[4])).unwrap();
        assert_eq!(b.index("f.txt"), b"1\r\n2\r\n3\n4\r\n");
    }

    /// A file of random lines; some share their text, some are not UTF-8.
    fn random(dice: &mut Dice, eol: &[u8]) -> Vec<Vec<u8>> {
        let lines = dice.roll(24);
        (0..lines)
            .map(|_| {
                let mut line = match dice.roll(8) {
                    0 => b"same".to_vec(),
                    1 => vec![0xff, 0xfe, 0xe9],
                    2 => Vec::new(),
                    n => format!("line {} {n}", dice.roll(12)).into_bytes(),
                };
                line.extend_from_slice(eol);
                line
            })
            .collect()
    }

    /// The same with some lines gone, some new, some others.
    fn changed_lines(dice: &mut Dice, lines: &[Vec<u8>], eol: &[u8]) -> Vec<Vec<u8>> {
        let mut out = Vec::new();
        for l in lines {
            match dice.roll(6) {
                0 => {}
                1 => {
                    out.extend(random(dice, eol).into_iter().take(1));
                    out.push(l.clone());
                }
                2 => out.extend(random(dice, eol).into_iter().take(1)),
                _ => out.push(l.clone()),
            }
        }
        out.extend(random(dice, eol).into_iter().take(usize::try_from(dice.roll(3)).unwrap()));
        out
    }

    fn joined(dice: &mut Dice, mut lines: Vec<Vec<u8>>) -> Vec<u8> {
        if dice.roll(3) == 0
            && let Some(last) = lines.last_mut()
            && !last.is_empty()
        {
            // Without a line feed at the end.
            while last.last().is_some_and(|b| matches!(b, b'\n' | b'\r')) {
                last.pop();
            }
        }
        lines.concat()
    }

    fn head_of(b: &Bench) -> Vec<u8> {
        b.git.run(&b.repo, &["cat-file", "blob", "HEAD:f.txt"], crate::Kind::Read).unwrap().stdout
    }

    /// Whatever is picked: staging it and unstaging the rest gives the same as git itself, every
    /// byte that is not picked stays, and picking everything is the whole file.
    #[test]
    fn picks_of_any_file_are_what_git_would_make_of_them() {
        let Some(b) = Bench::new() else { return };
        let mut dice = Dice(0x5bd1_e995_1234_5678);
        for round in 0..20 {
            let eol: &[u8] = if dice.roll(2) == 0 { b"\n" } else { b"\r\n" };
            git_ok(&b.git, &b.repo, &["config", "core.autocrlf", if dice.roll(3) == 0 { "true" } else { "false" }]);
            let old = random(&mut dice, eol);
            let new = changed_lines(&mut dice, &old, eol);
            let (old, new) = (joined(&mut dice, old), joined(&mut dice, new));
            if old.contains(&0) || new.contains(&0) || old.is_empty() || new.is_empty() {
                continue;
            }
            b.base("f.txt", &old);
            b.write("f.txt", &new);
            let diff = b.diff(&F);
            let lines = changed(&diff);
            if lines.is_empty() {
                continue;
            }
            let some = picks(lines.iter().filter(|_| dice.roll(2) == 0));
            let whole = {
                git_ok(&b.git, &b.repo, &["add", "f.txt"]);
                let whole = b.index("f.txt");
                git_ok(&b.git, &b.repo, &["reset", "-q"]);
                whole
            };
            if some.len() > 0 {
                b.stage(&F, &some).unwrap();
                assert_eq!(b.work("f.txt"), new, "round {round}: staging never touches the file");
                // Unstaging all of it is the start.
                let staged = b.diff(&Source::Staged { path: "f.txt", from: None });
                let all = changed(&staged);
                if !all.is_empty() {
                    b.unstage("f.txt", &picks(&all)).unwrap();
                }
                assert_eq!(b.index("f.txt"), head_of(&b), "round {round}");
            }
            // Block by block is the whole file.
            for _ in 0..200 {
                let diff = b.diff(&F);
                let Some(block) = first_block(&diff) else { break };
                b.stage(&F, &picks(&block)).unwrap();
            }
            assert_eq!(b.index("f.txt"), whole, "round {round}: all blocks one by one");
            // And back, block by block.
            for _ in 0..200 {
                let diff = b.diff(&Source::Staged { path: "f.txt", from: None });
                let Some(block) = first_block(&diff) else { break };
                b.unstage("f.txt", &picks(&block)).unwrap();
            }
            assert_eq!(b.index("f.txt"), head_of(&b), "round {round}: back");
            // Some of it taken back in the file, then the rest: what the index has, as git writes
            // it out.
            if some.len() > 0 {
                match b.discard(&F, &some) {
                    Ok(()) => {}
                    // Line ends that are not all the same are not touched.
                    Err(LinesError::Filtered) => continue,
                    Err(e) => panic!("round {round}: {e}"),
                }
            }
            let rest = changed(&b.diff(&F));
            if !rest.is_empty() {
                match b.discard(&F, &picks(&rest)) {
                    Ok(()) => {}
                    Err(LinesError::Filtered) => continue,
                    Err(e) => panic!("round {round}: {e}"),
                }
            }
            assert!(changed(&b.diff(&F)).is_empty(), "round {round}: nothing differs any more");
        }
    }

    fn first_block(diff: &FileDiff) -> Option<Vec<Line>> {
        let hunk = diff.hunks.first()?;
        let block: Vec<Line> = hunk
            .lines
            .iter()
            .skip_while(|l| l.kind == LineKind::Context)
            .take_while(|l| l.kind != LineKind::Context)
            .cloned()
            .collect();
        (!block.is_empty()).then_some(block)
    }

    #[test]
    fn names_with_spaces_and_folders_are_patched() {
        let Some(b) = Bench::new() else { return };
        std::fs::create_dir_all(b.repo.join("a folder")).unwrap();
        let name = "a folder/with ünï & (more).txt";
        b.base(name, b"1\n2\n");
        b.write(name, b"1\nTWO\n");
        let source = Source::Work { path: name, from: None };
        b.stage(&source, &pick(&[2], &[2])).unwrap();
        assert_eq!(b.index(name), b"1\nTWO\n");
        // With something staged the work tree against HEAD is another diff.
        b.write(name, b"1\nTWO\n3\n");
        let work = b.diff(&source).rev;
        let stale = b.git.stage_lines(&b.checkout(), &source, &work, &pick(&[], &[3]), &go().run());
        assert!(matches!(stale, Err(LinesError::Stale)));
        assert_eq!(Path::new(name).extension().unwrap(), "txt");
    }
}
