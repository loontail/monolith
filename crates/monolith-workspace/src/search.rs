//! Find and replace in files (W4-05; ide §4.3): ripgrep's own crates over a parallel walk.
//!
//! - **What is searched:** what the walk lists (`walk.rs`: protected and denied paths never,
//!   links never entered, `.gitignore` and generated folders unless asked), narrowed by the
//!   include and exclude globs. Each file is opened through the guard and read from the
//!   checked handle; files over [`SEARCH_FILE_CAP`], binary files (a NUL without a UTF-16
//!   BOM) and cloud placeholders (reading them would download them) are skipped.
//! - **How:** the text decoded as the editor decodes it (BOM, UTF-8, else the locale's guess),
//!   searched line by line by `grep-searcher` with a `grep-regex` matcher (a literal or a
//!   regex, case, whole word; CRLF-aware `$`). Empty matches are not matches.
//! - **Streaming:** files go out in batches at least [`BATCH_EVERY`] apart, then a summary.
//!   The caller's cancel flag is read between files and every batch tick, so a search stops
//!   within a few milliseconds. [`SEARCH_LINE_CAP`] lines stop it too.
//! - **Replace,** only on the user's click: each file is read again, refused (`conflict`)
//!   unless it is still the version (size and SHA-256) the search showed, refused when it
//!   decoded with errors, and written through the editor's write path (`write.rs`: the
//!   version check again, the file's encoding and BOM, line breaks as they are, view-only
//!   files refused). Only the lines the user kept change; every match on them is replaced,
//!   with `$1` and `${name}` from a regex ([`pieces`]).
//!
//! Nothing here logs a path, a pattern or contents.

use std::collections::HashSet;
use std::io::Read;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, mpsc};
use std::time::{Duration, Instant};

use globset::GlobSet;
use grep_matcher::{Captures, LineTerminator, Matcher};
use grep_regex::{RegexMatcher, RegexMatcherBuilder};
use grep_searcher::{BinaryDetection, Searcher, SearcherBuilder, Sink, SinkMatch};
use monolith_core::RootId;
use monolith_core::search::{
    LINE_MATCH_CAP, MatchRange, PREVIEW_BEFORE, PREVIEW_UNITS, ReplaceFile, ReplaceOutcome, SEARCH_FILE_CAP,
    SEARCH_LINE_CAP, SearchEvent, SearchFile, SearchLine, SearchOptions, SearchSummary,
};
use monolith_core::workspace::{FileVersion, FsErrorCode, SaveEncoding};

use crate::deny::DenyRules;
use crate::roots::Root;
use crate::walk::{Found, Walk, glob_set};
use crate::{FsResult, Workspace, filetime_ms, guard, paths, sha256_hex, text, version_tag, win, write};

/// Batches of results go out at least this far apart (ide §4.3).
pub const BATCH_EVERY: Duration = Duration::from_millis(16);
/// A search's pattern and globs, checked before anything runs.
pub struct Compiled {
    matcher: RegexMatcher,
    regex: bool,
    include: Option<GlobSet>,
    exclude: Option<GlobSet>,
    include_ignored: bool,
}

/// Checks the options: `invalid` for an empty or bad pattern or a bad glob.
pub fn compile(opts: &SearchOptions) -> FsResult<Compiled> {
    if opts.pattern.is_empty() || opts.pattern.len() > 4096 {
        return Err(FsErrorCode::Invalid);
    }
    let matcher = RegexMatcherBuilder::new()
        .case_insensitive(!opts.case_sensitive)
        .word(opts.whole_word)
        .fixed_strings(!opts.regex)
        .line_terminator(Some(b'\n'))
        .crlf(true)
        .build(&opts.pattern)
        .map_err(|_| FsErrorCode::Invalid)?;
    Ok(Compiled {
        matcher,
        regex: opts.regex,
        include: glob_set(&opts.include)?,
        exclude: glob_set(&opts.exclude)?,
        include_ignored: opts.include_ignored,
    })
}

fn searcher() -> Searcher {
    SearcherBuilder::new()
        .line_terminator(LineTerminator::crlf())
        .line_number(true)
        .binary_detection(BinaryDetection::none())
        .build()
}

/// The line without its terminator (`\n`, `\r\n`).
fn body(line: &[u8]) -> &[u8] {
    let line = line.strip_suffix(b"\n").unwrap_or(line);
    line.strip_suffix(b"\r").unwrap_or(line)
}

/// The non-empty matches of a line (its body), the first `cap` of them, as byte ranges.
fn line_matches(m: &RegexMatcher, line: &[u8], cap: usize) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let _ = m.find_iter(line, |hit| {
        if !hit.is_empty() {
            out.push((hit.start(), hit.end()));
        }
        out.len() < cap
    });
    out
}

/// UTF-16 columns of sorted byte offsets into `s` (an offset past the end gets the length).
fn columns(s: &str, offsets: &[usize]) -> Vec<u32> {
    let mut out = Vec::with_capacity(offsets.len());
    let mut units = 0u32;
    let mut it = offsets.iter().peekable();
    for (at, ch) in s.char_indices() {
        while let Some(o) = it.peek() {
            if **o > at {
                break;
            }
            out.push(units);
            it.next();
        }
        units += u32::try_from(ch.len_utf16()).unwrap_or(1);
    }
    out.extend(it.map(|_| units));
    out
}

/// The line's preview: from [`PREVIEW_BEFORE`] characters before the first match (blanks at
/// the start left out) for at most [`PREVIEW_UNITS`]; returns it and the byte offset it
/// starts at.
fn preview(line: &str, first: usize) -> (&str, usize) {
    let blanks = line.len() - line.trim_start().len();
    let mut start = first;
    for (n, (at, _)) in line[..first].char_indices().rev().enumerate() {
        if n >= PREVIEW_BEFORE {
            break;
        }
        start = at;
    }
    let start = if first >= blanks { start.max(blanks) } else { start };
    let mut units = 0usize;
    let mut end = line.len();
    for (at, ch) in line[start..].char_indices() {
        units += ch.len_utf16();
        if units > PREVIEW_UNITS {
            end = start + at;
            break;
        }
    }
    (&line[start..end], start)
}

/// One result line from a line's body and its matches.
fn result_line(number: u64, line: &str, hits: &[(usize, usize)]) -> SearchLine {
    let (text, start) = preview(line, hits.first().map_or(0, |h| h.0));
    let mut offsets: Vec<usize> = std::iter::once(start).chain(hits.iter().flat_map(|h| [h.0, h.1])).collect();
    offsets.sort_unstable();
    let cols = columns(line, &offsets);
    let col_of = |b: usize| offsets.binary_search(&b).ok().and_then(|i| cols.get(i).copied()).unwrap_or(0);
    SearchLine {
        line: u32::try_from(number).unwrap_or(u32::MAX),
        preview: text.to_string(),
        preview_start: col_of(start),
        cut_before: line[..start].trim_start() != "",
        matches: hits.iter().map(|h| MatchRange { start: col_of(h.0), end: col_of(h.1) }).collect(),
    }
}

/// Collects a file's matching lines.
struct Lines<'a> {
    matcher: &'a RegexMatcher,
    out: Vec<SearchLine>,
    /// Lines of the whole search so far, against [`SEARCH_LINE_CAP`].
    total: &'a AtomicU32,
    full: &'a AtomicBool,
}

impl Sink for Lines<'_> {
    type Error = std::io::Error;

    fn matched(&mut self, _: &Searcher, m: &SinkMatch<'_>) -> Result<bool, std::io::Error> {
        let first = m.line_number().unwrap_or(1);
        for (i, raw) in m.lines().enumerate() {
            let b = body(raw);
            let hits = line_matches(self.matcher, b, LINE_MATCH_CAP);
            if hits.is_empty() {
                continue;
            }
            // The text is a `str`, and lines split at `\n`: the body is valid UTF-8.
            let Ok(line) = std::str::from_utf8(b) else { continue };
            if self.total.fetch_add(1, Ordering::Relaxed) as usize >= SEARCH_LINE_CAP {
                self.full.store(true, Ordering::Relaxed);
                return Ok(false);
            }
            self.out.push(result_line(first + i as u64, line, &hits));
        }
        Ok(true)
    }
}

#[derive(Default)]
struct Counts {
    searched: AtomicU32,
    skipped_large: AtomicU32,
    lines: AtomicU32,
    full: AtomicBool,
}

/// What one search reads from the service.
struct Ctx<'a> {
    rules: &'a DenyRules,
    root: &'a Arc<Root>,
    siblings: &'a [Arc<Root>],
    compiled: &'a Compiled,
    tld: Option<&'a [u8]>,
    counts: &'a Counts,
}

impl Ctx<'_> {
    /// Searches one file the walk found; `None` when it has no match or is skipped.
    fn file(&self, f: &Found) -> Option<SearchFile> {
        if self.compiled.include.as_ref().is_some_and(|g| !g.is_match(&f.rel)) {
            return None;
        }
        if f.not_local || f.size > SEARCH_FILE_CAP {
            self.counts.skipped_large.fetch_add(1, Ordering::Relaxed);
            return None;
        }
        let r = guard::resolve(self.rules, self.root, self.siblings, &f.rel).ok()?;
        if r.info.is_dir() {
            return None;
        }
        if r.info.size > SEARCH_FILE_CAP {
            self.counts.skipped_large.fetch_add(1, Ordering::Relaxed);
            return None;
        }
        let mut file = win::reopen_read(&r.handle).ok()?;
        let mut bytes = Vec::with_capacity(usize::try_from(r.info.size).unwrap_or(0));
        file.by_ref().take(SEARCH_FILE_CAP + 1).read_to_end(&mut bytes).ok()?;
        drop(file);
        if bytes.len() as u64 > SEARCH_FILE_CAP {
            self.counts.skipped_large.fetch_add(1, Ordering::Relaxed);
            return None;
        }
        // Binary (no BOM and a NUL) is not searched.
        let decoded = text::decode_borrowed(&bytes, None, self.tld).ok()?;
        self.counts.searched.fetch_add(1, Ordering::Relaxed);
        let mut sink = Lines {
            matcher: &self.compiled.matcher,
            out: Vec::new(),
            total: &self.counts.lines,
            full: &self.counts.full,
        };
        searcher().search_slice(&self.compiled.matcher, decoded.text.as_bytes(), &mut sink).ok()?;
        if sink.out.is_empty() {
            return None;
        }
        let parts: Vec<&str> = r.parts.iter().map(String::as_str).collect();
        let view_only = write::is_view_only(&parts) || self.rules.in_view_only_tree(&paths::comps(&r.final_path));
        let size = bytes.len() as u64;
        Some(SearchFile {
            path: f.rel.clone(),
            version: FileVersion {
                size,
                mtime_ms: filetime_ms(r.info.write_time),
                tag: version_tag(r.info.size, r.info.write_time),
                sha256: Some(sha256_hex(&bytes)),
            },
            lines: sink.out,
            view_only,
            lossy: decoded.lossy,
        })
    }
}

/// A piece of a regex replacement.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Piece {
    Text(String),
    Group(usize),
}

/// Reads a regex replacement: `$$` is a dollar, `$N` and `${N}` a group by number, `${name}`
/// one by name; anything else is text as typed, a group the pattern does not have included.
/// The UI's preview (`lib/workspace/search.ts`) reads it the same way, so what the user
/// confirmed is what is written. (The grep crates' own interpolation reads `$1_x` as a group
/// named `1_x` and writes nothing for it.)
fn pieces(m: &RegexMatcher, with: &str) -> Vec<Piece> {
    let mut out = Vec::new();
    let mut text = String::new();
    let mut rest = with;
    while let Some(at) = rest.find('$') {
        text.push_str(&rest[..at]);
        let after = &rest[at + 1..];
        let digits = after.bytes().take_while(u8::is_ascii_digit).count();
        // The longest number that is a group: `$10` is group 1 and a `0` without a group 10.
        let number =
            (1..=digits).rev().find_map(|n| after[..n].parse().ok().filter(|g| *g < m.capture_count()).map(|g| (g, n)));
        let braced = after.strip_prefix('{').and_then(|b| b.split_once('}')).and_then(|(name, _)| {
            let group = match name.parse::<usize>() {
                Ok(n) => Some(n).filter(|n| *n < m.capture_count()),
                Err(_) => m.capture_index(name),
            };
            group.map(|g| (g, name.len() + 2))
        });
        if let Some(tail) = after.strip_prefix('$') {
            text.push('$');
            rest = tail;
        } else if let Some((group, len)) = number.or(braced) {
            if !text.is_empty() {
                out.push(Piece::Text(std::mem::take(&mut text)));
            }
            out.push(Piece::Group(group));
            rest = &after[len..];
        } else {
            text.push('$');
            rest = after;
        }
    }
    text.push_str(rest);
    if !text.is_empty() {
        out.push(Piece::Text(text));
    }
    out
}

/// Replaces every match on a line's body: with the groups of [`pieces`] for a regex, with the
/// text itself otherwise. Returns the new body and the count; `None` when the result is not
/// UTF-8 (a byte-level regex split a character).
fn replace_line(m: &RegexMatcher, regex: bool, line: &[u8], with: &str) -> Option<(String, u32)> {
    let mut dst = Vec::with_capacity(line.len() + with.len());
    let mut n = 0u32;
    if regex {
        let parts = pieces(m, with);
        let mut caps = m.new_captures().ok()?;
        m.replace_with_captures(line, &mut caps, &mut dst, |caps, dst| {
            if caps.get(0).is_some_and(|whole| !whole.is_empty()) {
                n += 1;
                for part in &parts {
                    match part {
                        Piece::Text(t) => dst.extend_from_slice(t.as_bytes()),
                        Piece::Group(g) => {
                            if let Some(hit) = caps.get(*g) {
                                dst.extend_from_slice(&line[hit]);
                            }
                        }
                    }
                }
            }
            true
        })
        .ok()?;
    } else {
        m.replace(line, &mut dst, |hit, dst| {
            if !hit.is_empty() {
                n += 1;
                dst.extend_from_slice(with.as_bytes());
            }
            true
        })
        .ok()?;
    }
    String::from_utf8(dst).ok().map(|s| (s, n))
}

/// The new text with every match on the kept lines replaced, and the count; `None` when a
/// kept line has no match (or does not exist).
fn replace_text(c: &Compiled, text: &str, lines: &HashSet<u32>, with: &str) -> Option<(String, u32)> {
    let mut out = String::with_capacity(text.len() + 64);
    let mut count = 0u32;
    let mut seen = 0usize;
    for (i, seg) in text.split_inclusive('\n').enumerate() {
        let number = u32::try_from(i + 1).unwrap_or(u32::MAX);
        if !lines.contains(&number) {
            out.push_str(seg);
            continue;
        }
        seen += 1;
        let b = body(seg.as_bytes());
        let (new, n) = replace_line(&c.matcher, c.regex, b, with)?;
        if n == 0 {
            return None;
        }
        out.push_str(&new);
        out.push_str(&seg[b.len()..]);
        count += n;
    }
    (seen == lines.len()).then_some((out, count))
}

impl Workspace {
    /// A new search's id and cancel flag ([`Workspace::cancel_search`]).
    pub fn begin_search(&self) -> (u64, Arc<AtomicBool>) {
        let id = self.next_search.fetch_add(1, Ordering::Relaxed) + 1;
        let flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut s) = self.searches.lock() {
            s.insert(id, Arc::clone(&flag));
        }
        (id, flag)
    }

    /// Stops a running search (its summary still goes out, `cancelled`).
    pub fn cancel_search(&self, id: u64) {
        if let Ok(s) = self.searches.lock()
            && let Some(flag) = s.get(&id)
        {
            flag.store(true, Ordering::Relaxed);
        }
    }

    /// Forgets a finished search.
    pub fn end_search(&self, id: u64) {
        if let Ok(mut s) = self.searches.lock() {
            s.remove(&id);
        }
    }

    /// Searches a root (blocking, several threads); `emit` gets batches of files at least
    /// [`BATCH_EVERY`] apart and then the summary, which is also returned. `cancel` stops it.
    pub fn search(
        &self,
        id: &RootId,
        opts: &SearchOptions,
        cancel: &AtomicBool,
        emit: &mut dyn FnMut(SearchEvent),
    ) -> FsResult<SearchSummary> {
        let started = Instant::now();
        let compiled = compile(opts)?;
        let (root, siblings) = self.find(id)?;
        if root.is_file {
            return Err(FsErrorCode::Invalid);
        }
        let rules = self.rules();
        let counts = Counts::default();
        let halt = AtomicBool::new(false);
        let ctx = Ctx {
            rules: &rules,
            root: &root,
            siblings: &siblings,
            compiled: &compiled,
            tld: self.tld.as_deref(),
            counts: &counts,
        };
        let threads = std::thread::available_parallelism().map_or(4, |n| n.get()).clamp(2, 8);
        let walk = Walk {
            rules: &rules,
            root: &root,
            siblings: &siblings,
            include_ignored: compiled.include_ignored,
            exclude: compiled.exclude.as_ref(),
            stop: &halt,
            threads,
        };
        let mut summary = SearchSummary::default();
        let (tx, rx) = mpsc::channel::<SearchFile>();
        let walked = std::thread::scope(|s| {
            let worker = s.spawn(|| {
                let tx = tx;
                walk.run("", &|f| {
                    if cancel.load(Ordering::Relaxed) || counts.full.load(Ordering::Relaxed) {
                        return false;
                    }
                    if !f.is_dir
                        && let Some(found) = ctx.file(&f)
                    {
                        let _ = tx.send(found);
                    }
                    !counts.full.load(Ordering::Relaxed)
                })
            });
            let mut batch: Vec<SearchFile> = Vec::new();
            let mut last = Instant::now();
            loop {
                let open = match rx.recv_timeout(BATCH_EVERY) {
                    Ok(f) => {
                        summary.files += 1;
                        summary.lines += u32::try_from(f.lines.len()).unwrap_or(0);
                        summary.matches +=
                            f.lines.iter().map(|l| u32::try_from(l.matches.len()).unwrap_or(0)).sum::<u32>();
                        batch.push(f);
                        true
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => true,
                    Err(mpsc::RecvTimeoutError::Disconnected) => false,
                };
                if cancel.load(Ordering::Relaxed) {
                    halt.store(true, Ordering::Relaxed);
                }
                let due = last.elapsed() >= BATCH_EVERY || !open;
                if due && !batch.is_empty() && !cancel.load(Ordering::Relaxed) {
                    if summary.first_ms.is_none() {
                        summary.first_ms = Some(ms(started));
                    }
                    emit(SearchEvent::Files { files: std::mem::take(&mut batch) });
                    last = Instant::now();
                }
                if !open {
                    break;
                }
            }
            worker.join().unwrap_or(Err(FsErrorCode::Unavailable))
        });
        walked?;
        summary.searched = counts.searched.load(Ordering::Relaxed);
        summary.skipped_large = counts.skipped_large.load(Ordering::Relaxed);
        summary.limit_hit = counts.full.load(Ordering::Relaxed);
        summary.cancelled = cancel.load(Ordering::Relaxed);
        summary.elapsed_ms = ms(started);
        tracing::debug!(
            root = %root.id,
            files = summary.files,
            searched = summary.searched,
            ms = summary.elapsed_ms,
            cancelled = summary.cancelled,
            "a search finished"
        );
        emit(SearchEvent::Done { summary: summary.clone() });
        Ok(summary)
    }

    /// Replaces the matches of `opts` on the kept lines of each file with `with` (the user's
    /// click), each file only while it is the version the search showed.
    pub fn replace(
        &self,
        id: &RootId,
        opts: &SearchOptions,
        with: &str,
        files: &[ReplaceFile],
    ) -> FsResult<Vec<ReplaceOutcome>> {
        let compiled = compile(opts)?;
        Ok(files.iter().map(|f| self.replace_one(id, &compiled, with, f)).collect())
    }

    fn replace_one(&self, id: &RootId, c: &Compiled, with: &str, f: &ReplaceFile) -> ReplaceOutcome {
        let fail = |code| ReplaceOutcome { path: f.path.clone(), replaced: 0, error: Some(code), version: None };
        if f.lines.is_empty() {
            return ReplaceOutcome { path: f.path.clone(), replaced: 0, error: None, version: None };
        }
        let file = match self.read_text(id, &f.path, None) {
            Ok(t) => t,
            Err(code) => return fail(code),
        };
        let same = file.version.size == f.version.size
            && matches!((&file.version.sha256, &f.version.sha256), (Some(a), Some(b)) if a.eq_ignore_ascii_case(b));
        if !same {
            return fail(FsErrorCode::Conflict);
        }
        if file.meta.lossy {
            return fail(FsErrorCode::Lossy);
        }
        let lines: HashSet<u32> = f.lines.iter().copied().collect();
        let Some((text, replaced)) = replace_text(c, &file.text, &lines, with) else {
            return fail(FsErrorCode::Conflict);
        };
        let encoding = SaveEncoding { encoding: file.meta.encoding.clone(), bom: file.meta.bom };
        match self.write_text(id, &f.path, &text, &encoding, Some(&file.version), false) {
            Ok(version) => ReplaceOutcome { path: f.path.clone(), replaced, error: None, version: Some(version) },
            Err(code) => fail(code),
        }
    }
}

fn ms(since: Instant) -> u32 {
    u32::try_from(since.elapsed().as_millis()).unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn opts(pattern: &str) -> SearchOptions {
        SearchOptions { pattern: pattern.into(), ..Default::default() }
    }

    fn lines_of(c: &Compiled, text: &str) -> Vec<SearchLine> {
        let total = AtomicU32::new(0);
        let full = AtomicBool::new(false);
        let mut sink = Lines { matcher: &c.matcher, out: Vec::new(), total: &total, full: &full };
        searcher().search_slice(&c.matcher, text.as_bytes(), &mut sink).unwrap();
        sink.out
    }

    #[test]
    fn literal_case_and_whole_word() {
        let text = "Foo foo\r\nfood\nbar FOO.\n";
        let c = compile(&opts("foo")).unwrap();
        let got = lines_of(&c, text);
        assert_eq!(got.iter().map(|l| l.line).collect::<Vec<_>>(), [1, 2, 3]);
        assert_eq!(got[0].matches, [MatchRange { start: 0, end: 3 }, MatchRange { start: 4, end: 7 }]);
        let c = compile(&SearchOptions { case_sensitive: true, ..opts("foo") }).unwrap();
        assert_eq!(lines_of(&c, text).iter().map(|l| l.line).collect::<Vec<_>>(), [1, 2]);
        let c = compile(&SearchOptions { whole_word: true, ..opts("foo") }).unwrap();
        let got = lines_of(&c, text);
        assert_eq!(got.iter().map(|l| l.line).collect::<Vec<_>>(), [1, 3]);
        assert_eq!(got[1].matches, [MatchRange { start: 4, end: 7 }]);
        // A literal pattern is not a regex.
        let c = compile(&opts("a.c")).unwrap();
        assert!(lines_of(&c, "abc\n").is_empty());
        assert_eq!(lines_of(&c, "xa.c\n").len(), 1);
    }

    #[test]
    fn regex_anchors_work_on_crlf_lines_and_empty_matches_do_not_count() {
        let c = compile(&SearchOptions { regex: true, ..opts(r"end$") }).unwrap();
        assert_eq!(lines_of(&c, "the end\r\nnot end here\r\n").iter().map(|l| l.line).collect::<Vec<_>>(), [1]);
        let c = compile(&SearchOptions { regex: true, ..opts("x*") }).unwrap();
        assert_eq!(lines_of(&c, "abc\nxx\n").iter().map(|l| l.line).collect::<Vec<_>>(), [2]);
        assert_eq!(compile(&SearchOptions { regex: true, ..opts("(") }).err(), Some(FsErrorCode::Invalid));
        assert_eq!(compile(&opts("")).err(), Some(FsErrorCode::Invalid));
        assert_eq!(compile(&SearchOptions { regex: true, ..opts(r"a\nb") }).err(), Some(FsErrorCode::Invalid));
    }

    #[test]
    fn columns_are_utf16_and_long_lines_are_cut_around_the_match() {
        let c = compile(&opts("мир")).unwrap();
        let got = lines_of(&c, "    привет 😀 мир\n");
        assert_eq!(got[0].preview, "привет 😀 мир");
        assert_eq!((got[0].preview_start, got[0].cut_before), (4, false));
        // "привет " is 7 units, the emoji 2, the space 1, after 4 blanks.
        assert_eq!(got[0].matches, [MatchRange { start: 14, end: 17 }]);
        let long = format!("{}needle{}\n", "a".repeat(1000), "b".repeat(1000));
        let c = compile(&opts("needle")).unwrap();
        let got = lines_of(&c, &long);
        assert_eq!((got[0].preview_start, got[0].cut_before), (974, true));
        assert_eq!(got[0].preview.encode_utf16().count(), PREVIEW_UNITS);
        assert!(got[0].preview.starts_with(&"a".repeat(26)) && got[0].preview[26..].starts_with("needle"));
        assert_eq!(got[0].matches, [MatchRange { start: 1000, end: 1006 }]);
    }

    /// The same cases as `search.test.ts`: what the preview shows is what is written.
    #[test]
    fn replacement_groups_read_as_the_preview_reads_them() {
        let c = compile(&SearchOptions { regex: true, ..opts(r"(\w)=(?P<v>\d+)(z)?") }).unwrap();
        for (with, want) in [
            ("$1_suffix", "a_suffix"),
            ("$1abc", "aabc"),
            ("${1}0", "a0"),
            ("${v}:$1 $$", "12:a $"),
            ("$0!", "a=12!"),
            ("$price", "$price"),
            ("${nope}", "${nope}"),
            ("$9", "$9"),
            ("[$3]", "[]"),
            ("100$", "100$"),
            ("${", "${"),
        ] {
            assert_eq!(replace_text(&c, "a=12", &[1].into(), with).unwrap().0, want, "{with}");
        }
    }

    #[test]
    fn replace_keeps_other_lines_and_their_breaks() {
        let c = compile(&opts("old")).unwrap();
        let text = "old old\r\nkeep old\nold\n";
        let (out, n) = replace_text(&c, text, &[1, 3].into(), "new").unwrap();
        assert_eq!(out, "new new\r\nkeep old\nnew\n");
        assert_eq!(n, 3);
        // A kept line without a match, or past the end: refused.
        assert!(replace_text(&c, text, &[2, 4].into(), "x").is_none());
        let c = compile(&SearchOptions { regex: true, ..opts(r"(\w+)=(?P<v>\d+)") }).unwrap();
        let (out, n) = replace_text(&c, "a=1 b=22\n", &[1].into(), "${v}:$1 $$").unwrap();
        assert_eq!((out.as_str(), n), ("1:a $ 22:b $\n", 2));
        // In literal mode `$1` is text.
        let c = compile(&opts("a")).unwrap();
        assert_eq!(replace_text(&c, "xa", &[1].into(), "$1").unwrap().0, "x$1");
        let c = compile(&SearchOptions { whole_word: true, ..opts("id") }).unwrap();
        assert_eq!(replace_text(&c, "id idx (id)", &[1].into(), "key").unwrap().0, "key idx (key)");
    }
}
