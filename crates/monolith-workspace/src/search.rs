//! Find and replace in files (W4-05; ide §4.3; files-editor.md 2.2, 6.1): ripgrep's own crates
//! over a parallel walk.
//!
//! - **What is searched:** what the walk lists (`walk.rs`: protected and denied paths never,
//!   links never entered, `.gitignore` and generated folders unless asked), narrowed by the
//!   include and exclude globs; or, with `only`, just the named files, which pass the same
//!   rules. Each file is opened through the guard and read from the checked handle; links,
//!   files over [`SEARCH_FILE_CAP`], binary files (a NUL without a UTF-16 BOM) and cloud
//!   placeholders (reading them would download them) are skipped. An editor's unsaved text
//!   (an overlay) is searched in place of its file's bytes, after the same guard check.
//! - **How:** the text decoded as the editor decodes it (BOM, UTF-8, else the locale's guess),
//!   searched line by line by `grep-searcher` with a `grep-regex` matcher (a literal or a
//!   regex, case, whole word; CRLF-aware `$`), with up to [`CONTEXT_MAX`] lines around each
//!   match line. Empty matches are not matches.
//! - **Streaming:** files go out in batches at least [`BATCH_EVERY`] apart, then a summary.
//!   The caller's cancel flag is read between files and every batch tick, so a search stops
//!   within a few milliseconds. `max_lines` lines stop it too.
//! - **Replace,** only on the user's click: each file is read again, refused (`conflict`)
//!   unless it is still the version (size and SHA-256) the search showed, refused when it
//!   decoded with errors, and written through the editor's write path (`write.rs`: the
//!   version check again, the file's encoding and BOM, line breaks as they are, guarded files
//!   refused). Only the lines the user kept change; every match on them is replaced, with `$1`
//!   and `${name}` from a regex ([`pieces`]), in the case of what it replaces when asked
//!   ([`preserve_case`]). The old bytes of what was written are kept in memory for one undo
//!   ([`Undos`]), which writes them back over exactly the versions the replace left.
//!
//! Nothing here logs a path, a pattern, a replacement or contents.

use std::collections::{HashMap, HashSet, VecDeque};
use std::io::Read;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering};
use std::sync::{Arc, mpsc};
use std::time::{Duration, Instant};

use globset::GlobSet;
use grep_matcher::{Captures, LineTerminator, Matcher};
use grep_regex::{ErrorKind, RegexMatcher, RegexMatcherBuilder};
use grep_searcher::{BinaryDetection, Searcher, SearcherBuilder, Sink, SinkContext, SinkMatch};
use monolith_core::RootId;
use monolith_core::search::{
    CONTEXT_MAX, ContextLine, LINE_MATCH_CAP, MatchRange, ONLY_CAP, PREVIEW_BEFORE, PREVIEW_UNITS, REPLACE_TEXT_CAP,
    ReplaceFile, ReplaceOutcome, ReplaceResult, ReplacedText, SEARCH_FILE_CAP, SEARCH_LINE_CAP, SEARCH_LINE_MAX,
    SearchEvent, SearchFile, SearchLine, SearchOptions, SearchOverlay, SearchSummary, UNDO_ENTRIES, UNDO_ENTRY_CAP,
    UNDO_TOTAL,
};
use monolith_core::workspace::{FileVersion, FsErrorCode, SaveEncoding};

use crate::deny::DenyRules;
use crate::gitignore::{self, Chain};
use crate::roots::Root;
use crate::walk::{Found, NOT_LOCAL, VCS, Walk, glob_set, read_small};
use crate::watch::{NOISE_ANYWHERE, NOISE_TOP, is_save_temp};
use crate::{FsResult, TEXT_CAP, Workspace, filetime_ms, guard, paths, sha256_hex, text, version_tag, win, write};

/// Batches of results go out at least this far apart (ide §4.3).
pub const BATCH_EVERY: Duration = Duration::from_millis(16);
/// The longest pattern.
const PATTERN_CAP: usize = 4096;

/// Why a search cannot run, found before anything runs. Nothing of it holds the pattern.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Problem {
    /// Not a valid expression; the regex engine's reason, without the pattern.
    Pattern(String),
    /// A line break in the pattern: the search works line by line.
    Multiline,
    /// A glob of the include or exclude list is not valid.
    Include,
    Exclude,
}

impl Problem {
    /// The code the UI reads.
    pub fn code(&self) -> &'static str {
        match self {
            Problem::Pattern(_) => "invalidPattern",
            Problem::Multiline => "multiline",
            Problem::Include => "invalidInclude",
            Problem::Exclude => "invalidExclude",
        }
    }

    /// What the UI shows after "Not a valid expression:".
    pub fn reason(&self) -> &str {
        match self {
            Problem::Pattern(reason) => reason,
            Problem::Multiline => "a line break",
            Problem::Include | Problem::Exclude => "not a valid pattern",
        }
    }
}

/// The last `error:` line of the regex engine's message (its first lines repeat the pattern),
/// or a plain reason when there is none or it would show the pattern.
fn reason_of(message: &str, pattern: &str) -> String {
    let line =
        message.lines().rev().find_map(|l| l.trim().strip_prefix("error:")).map(str::trim).filter(|l| !l.is_empty());
    let reason = match line {
        Some(l) => l.to_string(),
        None if message.starts_with("compiled regex exceeds size limit") => "the expression is too large".into(),
        None => "the expression cannot be read".into(),
    };
    // A short pattern is a word any reason may hold; a longer one never shows.
    if pattern.chars().count() >= 4 && reason.contains(pattern) {
        "the expression cannot be read".into()
    } else {
        reason
    }
}

/// A search's pattern and globs, checked before anything runs.
pub struct Compiled {
    matcher: RegexMatcher,
    regex: bool,
    include: Option<GlobSet>,
    exclude: Option<GlobSet>,
    include_ignored: bool,
    context: usize,
    cap: usize,
}

/// Checks the options: the pattern, its line breaks and the globs.
pub fn compile(opts: &SearchOptions) -> Result<Compiled, Problem> {
    if opts.pattern.is_empty() {
        return Err(Problem::Pattern("the text is empty".into()));
    }
    if opts.pattern.len() > PATTERN_CAP {
        return Err(Problem::Pattern("the text is too long".into()));
    }
    if opts.pattern.contains(['\n', '\r']) {
        return Err(Problem::Multiline);
    }
    let matcher = RegexMatcherBuilder::new()
        .case_insensitive(!opts.case_sensitive)
        .word(opts.whole_word)
        .fixed_strings(!opts.regex)
        .line_terminator(Some(b'\n'))
        .crlf(true)
        .build(&opts.pattern)
        .map_err(|e| match e.kind() {
            ErrorKind::NotAllowed(_) => Problem::Multiline,
            _ => Problem::Pattern(reason_of(&e.to_string(), &opts.pattern)),
        })?;
    Ok(Compiled {
        matcher,
        regex: opts.regex,
        include: glob_set(&opts.include).map_err(|_| Problem::Include)?,
        exclude: glob_set(&opts.exclude).map_err(|_| Problem::Exclude)?,
        include_ignored: opts.include_ignored,
        context: usize::from(opts.context.min(CONTEXT_MAX)),
        cap: opts.max_lines.map_or(SEARCH_LINE_CAP, |n| (n as usize).clamp(1, SEARCH_LINE_MAX)),
    })
}

fn searcher(context: usize) -> Searcher {
    SearcherBuilder::new()
        .line_terminator(LineTerminator::crlf())
        .line_number(true)
        .binary_detection(BinaryDetection::none())
        .before_context(context)
        .after_context(context)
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

/// The byte offset in `s` after at most [`PREVIEW_UNITS`] UTF-16 units from `start`.
fn cut_end(s: &str, start: usize) -> usize {
    let mut units = 0usize;
    for (at, ch) in s[start..].char_indices() {
        units += ch.len_utf16();
        if units > PREVIEW_UNITS {
            return start + at;
        }
    }
    s.len()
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
    (&line[start..cut_end(line, start)], start)
}

/// A context line's text: leading blanks off, cut to [`PREVIEW_UNITS`].
fn context_text(line: &str) -> String {
    let start = line.len() - line.trim_start().len();
    line[start..cut_end(line, start)].to_string()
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

/// Collects a file's matching lines and the lines around them.
struct Lines<'a> {
    matcher: &'a RegexMatcher,
    out: Vec<SearchLine>,
    context: Vec<ContextLine>,
    /// Context lines are asked for.
    around: bool,
    /// Lines of the whole search so far, against `cap`.
    total: &'a AtomicU32,
    full: &'a AtomicBool,
    cap: usize,
}

impl Sink for Lines<'_> {
    type Error = std::io::Error;

    fn matched(&mut self, _: &Searcher, m: &SinkMatch<'_>) -> Result<bool, std::io::Error> {
        let first = m.line_number().unwrap_or(1);
        for (i, raw) in m.lines().enumerate() {
            let b = body(raw);
            let hits = line_matches(self.matcher, b, LINE_MATCH_CAP);
            // The text is a `str`, and lines split at `\n`: the body is valid UTF-8.
            let Ok(line) = std::str::from_utf8(b) else { continue };
            let number = first + i as u64;
            if hits.is_empty() {
                // Only empty matches: a line around the others, not a result.
                if self.around {
                    let line =
                        ContextLine { line: u32::try_from(number).unwrap_or(u32::MAX), text: context_text(line) };
                    self.context.push(line);
                }
                continue;
            }
            if self.total.fetch_add(1, Ordering::Relaxed) as usize >= self.cap {
                self.full.store(true, Ordering::Relaxed);
                return Ok(false);
            }
            self.out.push(result_line(number, line, &hits));
        }
        Ok(true)
    }

    fn context(&mut self, _: &Searcher, c: &SinkContext<'_>) -> Result<bool, std::io::Error> {
        if let (Some(n), Ok(line)) = (c.line_number(), std::str::from_utf8(body(c.bytes()))) {
            self.context.push(ContextLine { line: u32::try_from(n).unwrap_or(u32::MAX), text: context_text(line) });
        }
        Ok(true)
    }
}

/// The context lines near enough to a reported match line, without the match lines (a line
/// whose only matches were empty is context to the searcher, and a match line past the cap is
/// gone).
fn near(context: Vec<ContextLine>, lines: &[SearchLine], reach: usize) -> Vec<ContextLine> {
    if reach == 0 || lines.is_empty() {
        return Vec::new();
    }
    let at: Vec<u32> = lines.iter().map(|l| l.line).collect();
    let reach = u32::try_from(reach).unwrap_or(u32::MAX);
    context
        .into_iter()
        .filter(|c| {
            let i = at.partition_point(|n| *n < c.line);
            let after = at.get(i).copied();
            let before = i.checked_sub(1).and_then(|j| at.get(j)).copied();
            after != Some(c.line)
                && (after.is_some_and(|a| a - c.line <= reach) || before.is_some_and(|b| c.line - b <= reach))
        })
        .collect()
}

#[derive(Default)]
struct Counts {
    searched: AtomicU32,
    skipped_large: AtomicU32,
    skipped_remote: AtomicU32,
    lines: AtomicU32,
    full: AtomicBool,
}

/// A path as the overlays are keyed: its components folded.
fn key_of(rel: &str) -> String {
    rel.split('/').map(paths::fold).collect::<Vec<_>>().join("/")
}

/// What one search reads from the service.
struct Ctx<'a> {
    rules: &'a DenyRules,
    root: &'a Arc<Root>,
    siblings: &'a [Arc<Root>],
    compiled: &'a Compiled,
    overlays: &'a HashMap<String, &'a str>,
    tld: Option<&'a [u8]>,
    counts: &'a Counts,
}

impl Ctx<'_> {
    /// Searches one file the walk found (or `only` named); `None` when it has no match or is
    /// skipped.
    fn file(&self, f: &Found) -> Option<SearchFile> {
        if f.link || self.compiled.include.as_ref().is_some_and(|g| !g.is_match(&f.rel)) {
            return None;
        }
        let overlay = self.overlays.get(&key_of(&f.rel)).copied();
        if overlay.is_none() {
            if f.not_local {
                self.counts.skipped_remote.fetch_add(1, Ordering::Relaxed);
                return None;
            }
            if f.size > SEARCH_FILE_CAP {
                self.counts.skipped_large.fetch_add(1, Ordering::Relaxed);
                return None;
            }
        }
        let r = guard::resolve(self.rules, self.root, self.siblings, &f.rel).ok()?;
        if r.info.is_dir() || r.redirected {
            return None;
        }
        let parts: Vec<&str> = r.parts.iter().map(String::as_str).collect();
        let guarded = write::is_view_only(&parts) || self.rules.in_view_only_tree(&paths::comps(&r.final_path));
        let (bytes, text, lossy) = match overlay {
            Some(text) => (None, std::borrow::Cow::Borrowed(text), false),
            None => {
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
                let (text, lossy) = (decoded.text.into_owned(), decoded.lossy);
                (Some(bytes), std::borrow::Cow::Owned(text), lossy)
            }
        };
        self.counts.searched.fetch_add(1, Ordering::Relaxed);
        let mut sink = Lines {
            matcher: &self.compiled.matcher,
            out: Vec::new(),
            context: Vec::new(),
            around: self.compiled.context > 0,
            total: &self.counts.lines,
            full: &self.counts.full,
            cap: self.compiled.cap,
        };
        searcher(self.compiled.context).search_slice(&self.compiled.matcher, text.as_bytes(), &mut sink).ok()?;
        if sink.out.is_empty() {
            return None;
        }
        let context = near(sink.context, &sink.out, self.compiled.context);
        let version = bytes.map(|bytes| FileVersion {
            size: bytes.len() as u64,
            mtime_ms: filetime_ms(r.info.write_time),
            tag: version_tag(r.info.size, r.info.write_time),
            sha256: Some(sha256_hex(&bytes)),
        });
        Some(SearchFile {
            path: f.rel.clone(),
            overlay: version.is_none(),
            version,
            lines: sink.out,
            context,
            guarded,
            lossy,
        })
    }

    /// What `only` names, checked as the walk would have listed it: a file below no generated,
    /// ignored, excluded or VCS folder, not a save's temp file, and found by the guard.
    fn named(&self, rel: &str, ignores: &std::sync::Mutex<HashMap<String, Chain>>) -> Option<Found> {
        let parts = guard::check_relative(rel).ok()?;
        let (name, folders) = parts.split_last()?;
        let folded: Vec<String> = parts.iter().map(|p| paths::fold(p)).collect();
        if parts.iter().any(|p| self.rules.is_protected_name(p))
            || folded.iter().any(|c| VCS.contains(&c.as_str()))
            || is_save_temp(&paths::fold(name))
        {
            return None;
        }
        if !self.compiled.include_ignored {
            let noise = folded[..folders.len()]
                .iter()
                .enumerate()
                .any(|(i, c)| NOISE_ANYWHERE.contains(&c.as_str()) || (i == 0 && NOISE_TOP.contains(&c.as_str())));
            if noise {
                return None;
            }
        }
        let rel = parts.join("/");
        if self.compiled.exclude.as_ref().is_some_and(|g| g.is_match(&rel)) {
            return None;
        }
        if !self.compiled.include_ignored {
            let key = key_of(&folders.join("/"));
            let ignored = {
                let mut cache = ignores.lock().ok()?;
                let chain = cache.entry(key).or_insert_with(|| {
                    Chain::load(folders, |p| read_small(self.rules, self.root, self.siblings, p, gitignore::FILE_CAP))
                });
                // A folder on the way that is ignored leaves the file out, as the walk would.
                chain.is_ignored(&parts, false)
            };
            if ignored {
                return None;
            }
        }
        let r = guard::resolve(self.rules, self.root, self.siblings, &rel).ok()?;
        if r.info.is_dir() {
            return None;
        }
        Some(Found {
            rel,
            is_dir: false,
            link: r.redirected,
            size: r.info.size,
            not_local: r.info.attributes & NOT_LOCAL != 0,
        })
    }
}

// ---- Replace ----

/// A piece of a regex replacement.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Piece {
    Text(String),
    Group(usize),
}

/// Reads a regex replacement: `$$` is a dollar, `$N` and `${N}` a group by number, `${name}`
/// one by name; anything else is text as typed, a group the pattern does not have included.
/// The UI's preview (`lib/workspace/find/preview.ts`) reads it the same way, so what the user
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

/// Separators of the parts [`preserve_case`] treats one by one.
const PART_MARKS: [char; 2] = ['-', '_'];

fn is_upper(c: char) -> bool {
    c.to_uppercase().eq(std::iter::once(c)) && !c.to_lowercase().eq(std::iter::once(c))
}

/// One part of [`preserve_case`].
fn case_of_one(matched: &str, with: &str) -> String {
    let upper = matched.to_uppercase();
    let lower = matched.to_lowercase();
    // Letters without a case say nothing.
    if upper == lower {
        return with.to_string();
    }
    if matched == upper {
        return with.to_uppercase();
    }
    if matched == lower {
        return with.to_lowercase();
    }
    let mut chars = with.chars();
    let Some(first) = chars.next() else { return String::new() };
    let head: String = if matched.chars().next().is_some_and(is_upper) {
        first.to_uppercase().collect()
    } else {
        first.to_lowercase().collect()
    };
    head + chars.as_str()
}

/// `with` in the case of what it replaces (files-editor.md 2.2): an all-upper match gives an
/// all-upper replacement, all-lower all-lower, a capitalised one a capitalised one; parts split
/// at `-` or `_` follow the same rule when both sides have the same number of them. The UI's
/// `preserveCase` does the same; both test files hold the same table.
pub fn preserve_case(matched: &str, with: &str) -> String {
    let from: Vec<&str> = matched.split(PART_MARKS).collect();
    let to: Vec<&str> = with.split(PART_MARKS).collect();
    if from.len() < 2 || from.len() != to.len() {
        return case_of_one(matched, with);
    }
    let marks: Vec<char> = with.chars().filter(|c| PART_MARKS.contains(c)).collect();
    let mut out = String::with_capacity(with.len());
    for (i, part) in to.iter().enumerate() {
        out.push_str(&case_of_one(from.get(i).copied().unwrap_or(""), part));
        if let Some(mark) = marks.get(i) {
            out.push(*mark);
        }
    }
    out
}

/// What one match becomes, in its case when `preserve` asks for it.
fn cased(matched: &[u8], new: Vec<u8>, preserve: bool) -> Vec<u8> {
    if !preserve {
        return new;
    }
    match (std::str::from_utf8(matched), String::from_utf8(new)) {
        (Ok(m), Ok(n)) => preserve_case(m, &n).into_bytes(),
        (_, Ok(n)) => n.into_bytes(),
        (_, Err(e)) => e.into_bytes(),
    }
}

/// Replaces every match on a line's body: with the groups of [`pieces`] for a regex, with the
/// text itself otherwise. Returns the new body and the count; `None` when the result is not
/// UTF-8 (a byte-level regex split a character).
fn replace_line(m: &RegexMatcher, regex: bool, line: &[u8], with: &str, preserve: bool) -> Option<(String, u32)> {
    let mut dst = Vec::with_capacity(line.len() + with.len());
    let mut n = 0u32;
    if regex {
        let parts = pieces(m, with);
        let mut caps = m.new_captures().ok()?;
        m.replace_with_captures(line, &mut caps, &mut dst, |caps, dst| {
            if let Some(whole) = caps.get(0).filter(|w| !w.is_empty()) {
                n += 1;
                let mut new = Vec::new();
                for part in &parts {
                    match part {
                        Piece::Text(t) => new.extend_from_slice(t.as_bytes()),
                        Piece::Group(g) => {
                            if let Some(hit) = caps.get(*g) {
                                new.extend_from_slice(&line[hit]);
                            }
                        }
                    }
                }
                dst.extend_from_slice(&cased(&line[whole], new, preserve));
            }
            true
        })
        .ok()?;
    } else {
        m.replace(line, &mut dst, |hit, dst| {
            if !hit.is_empty() {
                n += 1;
                dst.extend_from_slice(&cased(&line[hit], with.as_bytes().to_vec(), preserve));
            }
            true
        })
        .ok()?;
    }
    String::from_utf8(dst).ok().map(|s| (s, n))
}

/// The new text with every match on the kept lines replaced, and the count; `None` when a
/// kept line has no match (or does not exist).
fn replace_text(c: &Compiled, text: &str, lines: &HashSet<u32>, with: &str, preserve: bool) -> Option<(String, u32)> {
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
        let (new, n) = replace_line(&c.matcher, c.regex, b, with, preserve)?;
        if n == 0 {
            return None;
        }
        out.push_str(&new);
        out.push_str(&seg[b.len()..]);
        count += n;
    }
    (seen == lines.len()).then_some((out, count))
}

/// The text of an editor (or a line of the replace dialog) with the matches on `lines`
/// replaced: the same work as a replace in a file, without a file. `conflict` when a kept line
/// has no match any more.
pub fn replace_in_text(
    opts: &SearchOptions,
    with: &str,
    preserve: bool,
    text: &str,
    lines: &[u32],
) -> FsResult<ReplacedText> {
    if text.len() > REPLACE_TEXT_CAP {
        return Err(FsErrorCode::TooLarge);
    }
    let c = compile(opts).map_err(|_| FsErrorCode::Invalid)?;
    let lines: HashSet<u32> = lines.iter().copied().collect();
    let (text, replaced) = replace_text(&c, text, &lines, with, preserve).ok_or(FsErrorCode::Conflict)?;
    Ok(ReplacedText { text, replaced })
}

// ---- Undo ----

/// One written file of a replace: its bytes before, and the version the replace left.
struct UndoFile {
    rel: String,
    old: Vec<u8>,
    left: FileVersion,
}

struct UndoEntry {
    id: u64,
    root: RootId,
    files: Vec<UndoFile>,
    bytes: usize,
}

/// The undo entries of the run's replaces, in memory only: at most [`UNDO_ENTRIES`] and
/// [`UNDO_TOTAL`] bytes, the oldest dropped first. An entry is used up by its undo.
#[derive(Default)]
pub struct Undos {
    entries: VecDeque<UndoEntry>,
    next: u64,
}

impl Undos {
    fn total(&self) -> usize {
        self.entries.iter().map(|e| e.bytes).sum()
    }

    fn keep(&mut self, root: RootId, files: Vec<UndoFile>) -> u64 {
        let bytes = files.iter().map(|f| f.old.len()).sum();
        self.next += 1;
        let id = self.next;
        self.entries.push_back(UndoEntry { id, root, files, bytes });
        while self.entries.len() > UNDO_ENTRIES || self.total() > UNDO_TOTAL {
            self.entries.pop_front();
        }
        id
    }

    fn take(&mut self, id: u64) -> Option<UndoEntry> {
        let at = self.entries.iter().position(|e| e.id == id)?;
        self.entries.remove(at)
    }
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

    /// Searches a root (blocking, several threads), with `overlays` in place of their files'
    /// disk text; `emit` gets batches of files at least [`BATCH_EVERY`] apart and then the
    /// summary, which is also returned. `cancel` stops it.
    pub fn search(
        &self,
        id: &RootId,
        opts: &SearchOptions,
        overlays: &[SearchOverlay],
        cancel: &AtomicBool,
        emit: &mut dyn FnMut(SearchEvent),
    ) -> FsResult<SearchSummary> {
        let started = Instant::now();
        let compiled = compile(opts).map_err(|_| FsErrorCode::Invalid)?;
        let (root, siblings) = self.find(id)?;
        if root.is_file {
            return Err(FsErrorCode::Invalid);
        }
        if opts.only.as_ref().is_some_and(|o| o.len() > ONLY_CAP) {
            return Err(FsErrorCode::TooLarge);
        }
        let overlays: HashMap<String, &str> = overlays.iter().map(|o| (key_of(&o.path), o.text.as_str())).collect();
        let rules = self.rules();
        let counts = Counts::default();
        let halt = AtomicBool::new(false);
        let ctx = Ctx {
            rules: &rules,
            root: &root,
            siblings: &siblings,
            compiled: &compiled,
            overlays: &overlays,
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
        let stopped = || cancel.load(Ordering::Relaxed) || counts.full.load(Ordering::Relaxed);
        let mut summary = SearchSummary::default();
        let (tx, rx) = mpsc::channel::<SearchFile>();
        let walked = std::thread::scope(|s| {
            let worker = s.spawn(|| {
                let tx = tx;
                match &opts.only {
                    None => walk
                        .run("", &|f| {
                            if stopped() {
                                return false;
                            }
                            if !f.is_dir
                                && let Some(found) = ctx.file(&f)
                            {
                                let _ = tx.send(found);
                            }
                            !counts.full.load(Ordering::Relaxed)
                        })
                        .map(|_| ()),
                    // The named files on the same number of threads, each taking the next.
                    Some(only) => {
                        let next = AtomicUsize::new(0);
                        let ignores = std::sync::Mutex::new(HashMap::new());
                        std::thread::scope(|inner| {
                            for _ in 0..threads.min(only.len()) {
                                let tx = tx.clone();
                                let (next, ignores, ctx, halt) = (&next, &ignores, &ctx, &halt);
                                inner.spawn(move || {
                                    while let Some(rel) = only.get(next.fetch_add(1, Ordering::Relaxed)) {
                                        if stopped() || halt.load(Ordering::Relaxed) {
                                            return;
                                        }
                                        if let Some(found) = ctx.named(rel, ignores).and_then(|f| ctx.file(&f)) {
                                            let _ = tx.send(found);
                                        }
                                    }
                                });
                            }
                        });
                        Ok(())
                    }
                }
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
        summary.skipped_remote = counts.skipped_remote.load(Ordering::Relaxed);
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
    /// click), each file only while it is the version the search showed. The old bytes of what
    /// it wrote become one undo entry while they fit [`UNDO_ENTRY_CAP`].
    pub fn replace(
        &self,
        id: &RootId,
        opts: &SearchOptions,
        with: &str,
        preserve: bool,
        files: &[ReplaceFile],
    ) -> FsResult<ReplaceResult> {
        let compiled = compile(opts).map_err(|_| FsErrorCode::Invalid)?;
        let mut kept: Vec<UndoFile> = Vec::new();
        let mut bytes = 0usize;
        let mut outcomes = Vec::with_capacity(files.len());
        for f in files {
            let (outcome, old) = self.replace_one(id, &compiled, with, preserve, f);
            if let Some(undo) = old {
                bytes = bytes.saturating_add(undo.old.len());
                // Over the cap the replace has no undo: nothing of it is kept.
                if bytes > UNDO_ENTRY_CAP {
                    kept = Vec::new();
                } else {
                    kept.push(undo);
                }
            }
            outcomes.push(outcome);
        }
        let undo = if kept.is_empty() || bytes > UNDO_ENTRY_CAP {
            None
        } else {
            self.undos.lock().ok().map(|mut u| u.keep(id.clone(), kept))
        };
        Ok(ReplaceResult { outcomes, undo })
    }

    /// A file's bytes and their version, read whole through the guard.
    fn read_raw(&self, id: &RootId, rel: &str) -> FsResult<(Vec<u8>, guard::Resolved)> {
        let r = self.resolve(id, rel)?;
        if r.info.is_dir() {
            return Err(FsErrorCode::Invalid);
        }
        if r.info.size > TEXT_CAP {
            return Err(FsErrorCode::TooLarge);
        }
        let mut f = win::reopen_read(&r.handle).map_err(|e| guard::io_code(&e))?;
        let mut bytes = Vec::with_capacity(usize::try_from(r.info.size).unwrap_or(0));
        f.by_ref().take(TEXT_CAP + 1).read_to_end(&mut bytes).map_err(|e| guard::io_code(&e))?;
        if bytes.len() as u64 > TEXT_CAP {
            return Err(FsErrorCode::TooLarge);
        }
        Ok((bytes, r))
    }

    fn replace_one(
        &self,
        id: &RootId,
        c: &Compiled,
        with: &str,
        preserve: bool,
        f: &ReplaceFile,
    ) -> (ReplaceOutcome, Option<UndoFile>) {
        let fail =
            |code| (ReplaceOutcome { path: f.path.clone(), replaced: 0, error: Some(code), version: None }, None);
        if f.lines.is_empty() {
            return (ReplaceOutcome { path: f.path.clone(), replaced: 0, error: None, version: None }, None);
        }
        let (bytes, r) = match self.read_raw(id, &f.path) {
            Ok(read) => read,
            Err(code) => return fail(code),
        };
        let same = bytes.len() as u64 == f.version.size
            && f.version.sha256.as_ref().is_some_and(|want| sha256_hex(&bytes).eq_ignore_ascii_case(want));
        if !same {
            return fail(FsErrorCode::Conflict);
        }
        let (text, meta) = match text::decode(&bytes, None, self.tld.as_deref()) {
            Ok(t) => t,
            Err(code) => return fail(code),
        };
        if meta.lossy {
            return fail(FsErrorCode::Lossy);
        }
        let lines: HashSet<u32> = f.lines.iter().copied().collect();
        let Some((text, replaced)) = replace_text(c, &text, &lines, with, preserve) else {
            return fail(FsErrorCode::Conflict);
        };
        let read = FileVersion {
            size: bytes.len() as u64,
            mtime_ms: filetime_ms(r.info.write_time),
            tag: version_tag(r.info.size, r.info.write_time),
            sha256: Some(sha256_hex(&bytes)),
        };
        drop(r);
        let encoding = SaveEncoding { encoding: meta.encoding.clone(), bom: meta.bom };
        match self.write_text(id, &f.path, &text, &encoding, Some(&read), false) {
            Ok(version) => (
                ReplaceOutcome { path: f.path.clone(), replaced, error: None, version: Some(version.clone()) },
                Some(UndoFile { rel: f.path.clone(), old: bytes, left: version }),
            ),
            Err(code) => fail(code),
        }
    }

    /// Writes back the bytes a replace changed, each file only while it is the version the
    /// replace left (`conflict` otherwise). The entry is used up; an unknown or dropped one is
    /// `notFound`.
    pub fn replace_undo(&self, undo: u64) -> FsResult<Vec<ReplaceOutcome>> {
        let entry = self.undos.lock().map_err(|_| FsErrorCode::Unavailable)?.take(undo).ok_or(FsErrorCode::NotFound)?;
        Ok(entry
            .files
            .iter()
            .map(|f| match self.write_bytes(&entry.root, &f.rel, &f.old, Some(&f.left), false) {
                Ok(version) => ReplaceOutcome { path: f.rel.clone(), replaced: 0, error: None, version: Some(version) },
                Err(code) => ReplaceOutcome { path: f.rel.clone(), replaced: 0, error: Some(code), version: None },
            })
            .collect())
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

    fn found(c: &Compiled, text: &str) -> (Vec<SearchLine>, Vec<ContextLine>) {
        let total = AtomicU32::new(0);
        let full = AtomicBool::new(false);
        let mut sink = Lines {
            matcher: &c.matcher,
            out: Vec::new(),
            context: Vec::new(),
            around: c.context > 0,
            total: &total,
            full: &full,
            cap: c.cap,
        };
        searcher(c.context).search_slice(&c.matcher, text.as_bytes(), &mut sink).unwrap();
        let context = near(sink.context, &sink.out, c.context);
        (sink.out, context)
    }

    fn lines_of(c: &Compiled, text: &str) -> Vec<SearchLine> {
        found(c, text).0
    }

    fn replaced(c: &Compiled, text: &str, lines: &[u32], with: &str) -> Option<(String, u32)> {
        replace_text(c, text, &lines.iter().copied().collect(), with, false)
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
    }

    #[test]
    fn problems_name_their_kind_and_never_the_pattern() {
        let bad = |o: SearchOptions| compile(&o).err().unwrap();
        let secret = "sk-not-a-real-secret-0042";
        let p = bad(SearchOptions { regex: true, ..opts(&format!("({secret}")) });
        assert_eq!((p.code(), p.reason()), ("invalidPattern", "unclosed group"));
        let p = bad(SearchOptions { regex: true, ..opts(&format!("{secret}[z-a]")) });
        assert_eq!(p.code(), "invalidPattern");
        assert!(!p.reason().contains(secret) && !p.reason().is_empty(), "{p:?}");
        let p = bad(SearchOptions { regex: true, ..opts(&format!(r"{secret}\p{{Nope}}")) });
        assert!(!p.reason().contains(secret), "{p:?}");
        assert_eq!(bad(opts("")).code(), "invalidPattern");
        assert_eq!(bad(opts(&"x".repeat(PATTERN_CAP + 1))).code(), "invalidPattern");
        // A line break, typed or written as an escape, is "line by line".
        assert_eq!(bad(opts("a\nb")), Problem::Multiline);
        assert_eq!(bad(opts("a\r\nb")), Problem::Multiline);
        assert_eq!(bad(SearchOptions { regex: true, ..opts(r"a\nb") }), Problem::Multiline);
        assert_eq!(bad(SearchOptions { include: vec!["a[".into()], ..opts("x") }), Problem::Include);
        assert_eq!(bad(SearchOptions { exclude: vec!["{a".into()], ..opts("x") }), Problem::Exclude);
        // Only the engine's own last line is taken, and never one that holds the pattern.
        assert_eq!(reason_of("regex parse error:\n    (abc\n    ^\nerror: unclosed group", "(abc"), "unclosed group");
        assert_eq!(reason_of("error: near (abc", "(abc"), "the expression cannot be read");
        assert_eq!(reason_of("compiled regex exceeds size limit of 100", "x"), "the expression is too large");
        assert_eq!(reason_of("error: unclosed group", "group"), "the expression cannot be read");
        assert_eq!(reason_of("error: unclosed group", "gro"), "unclosed group");
    }

    #[test]
    fn context_lines_stop_at_the_edges_and_join_groups() {
        let text = "one\ntwo hit\nthree\nfour\nfive\nsix\nseven hit\neight\n";
        let c = compile(&SearchOptions { context: 2, ..opts("hit") }).unwrap();
        let (lines, context) = found(&c, text);
        assert_eq!(lines.iter().map(|l| l.line).collect::<Vec<_>>(), [2, 7]);
        assert_eq!(context.iter().map(|l| l.line).collect::<Vec<_>>(), [1, 3, 4, 5, 6, 8]);
        assert_eq!(context[0].text, "one");
        // Groups that touch are one: a line between two match lines is there once.
        let c = compile(&SearchOptions { context: 3, ..opts("hit") }).unwrap();
        let (_, context) = found(&c, "a hit\nb\nc hit\n");
        assert_eq!(context.iter().map(|l| l.line).collect::<Vec<_>>(), [2]);
        // Leading blanks go; long lines are cut; the cap of five holds.
        let c = compile(&SearchOptions { context: 9, ..opts("hit") }).unwrap();
        let long = format!("    {}\n", "z".repeat(1000));
        let text = format!("{}hit\n{long}", "x\n".repeat(8));
        let (_, context) = found(&c, &text);
        assert_eq!(context.iter().map(|l| l.line).collect::<Vec<_>>(), [4, 5, 6, 7, 8, 10]);
        assert_eq!(context[5].text.encode_utf16().count(), PREVIEW_UNITS);
        assert!(context[5].text.starts_with('z'));
        // A line whose only match is empty is context, not a result.
        let c = compile(&SearchOptions { regex: true, context: 1, ..opts("x*") }).unwrap();
        let (lines, context) = found(&c, "abc\nxx\ndef\n");
        assert_eq!(lines.iter().map(|l| l.line).collect::<Vec<_>>(), [2]);
        assert_eq!(context.iter().map(|l| l.line).collect::<Vec<_>>(), [1, 3]);
        // Without context there is none.
        let c = compile(&opts("hit")).unwrap();
        assert!(found(&c, "a\nhit\nb\n").1.is_empty());
    }

    #[test]
    fn the_line_cap_is_asked_for_and_bounded() {
        let text: String = (0..30).map(|i| format!("hit {i}\n")).collect();
        let c = compile(&SearchOptions { max_lines: Some(10), ..opts("hit") }).unwrap();
        assert_eq!(lines_of(&c, &text).len(), 10);
        assert_eq!(compile(&SearchOptions { max_lines: Some(u32::MAX), ..opts("x") }).unwrap().cap, SEARCH_LINE_MAX);
        assert_eq!(compile(&SearchOptions { max_lines: Some(0), ..opts("x") }).unwrap().cap, 1);
        assert_eq!(compile(&opts("x")).unwrap().cap, SEARCH_LINE_CAP);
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

    /// The same cases as `find/preview.test.ts`: what the preview shows is what is written.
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
            assert_eq!(replaced(&c, "a=12", &[1], with).unwrap().0, want, "{with}");
        }
    }

    /// The same table as `find/preview.test.ts` (`PRESERVE_CASES`).
    const PRESERVE_CASES: &[(&str, &str, &str)] = &[
        ("foo", "bar", "bar"),
        ("FOO", "bar", "BAR"),
        ("Foo", "bar", "Bar"),
        ("foo", "Bar", "bar"),
        ("Foo", "bAR", "BAR"),
        ("fOO", "Bar", "bar"),
        ("123", "Xy", "Xy"),
        ("foo-bar", "baz-qux", "baz-qux"),
        ("Foo-Bar", "baz-qux", "Baz-Qux"),
        ("FOO_BAR", "baz_qux", "BAZ_QUX"),
        ("foo-Bar", "baz_qux", "baz_Qux"),
        ("foo-bar", "bazqux", "bazqux"),
        ("FOO-BAR", "baz", "BAZ"),
        ("Foo", "", ""),
        ("Ärger", "öl", "Öl"),
        ("ÄRGER", "öl", "ÖL"),
    ];

    #[test]
    fn preserve_case_follows_the_shared_table() {
        for (matched, with, want) in PRESERVE_CASES {
            assert_eq!(preserve_case(matched, with), *want, "{matched} {with}");
        }
    }

    #[test]
    fn replace_keeps_other_lines_and_their_breaks() {
        let c = compile(&opts("old")).unwrap();
        let text = "old old\r\nkeep old\nold\n";
        let (out, n) = replaced(&c, text, &[1, 3], "new").unwrap();
        assert_eq!(out, "new new\r\nkeep old\nnew\n");
        assert_eq!(n, 3);
        // A kept line without a match, or past the end: refused.
        assert!(replaced(&c, text, &[2, 4], "x").is_none());
        let c = compile(&SearchOptions { regex: true, ..opts(r"(\w+)=(?P<v>\d+)") }).unwrap();
        let (out, n) = replaced(&c, "a=1 b=22\n", &[1], "${v}:$1 $$").unwrap();
        assert_eq!((out.as_str(), n), ("1:a $ 22:b $\n", 2));
        // In literal mode `$1` is text.
        let c = compile(&opts("a")).unwrap();
        assert_eq!(replaced(&c, "xa", &[1], "$1").unwrap().0, "x$1");
        let c = compile(&SearchOptions { whole_word: true, ..opts("id") }).unwrap();
        assert_eq!(replaced(&c, "id idx (id)", &[1], "key").unwrap().0, "key idx (key)");
    }

    #[test]
    fn replace_keeps_the_case_when_asked() {
        let c = compile(&opts("old_name")).unwrap();
        let text = "old_name OLD_NAME Old_Name\n";
        let (out, n) = replace_text(&c, text, &[1].into(), "new_value", true).unwrap();
        assert_eq!((out.as_str(), n), ("new_value NEW_VALUE New_Value\n", 3));
        let c = compile(&SearchOptions { regex: true, ..opts(r"(\w+)Id") }).unwrap();
        let (out, _) = replace_text(&c, "userId UserId\n", &[1].into(), "${1}Key", true).unwrap();
        assert_eq!(out, "userKey UserKey\n");
        assert_eq!(
            replace_in_text(&opts("a"), "b", false, "xa\nya\n", &[2]).unwrap(),
            ReplacedText { text: "xa\nyb\n".into(), replaced: 1 }
        );
        assert_eq!(replace_in_text(&opts("a"), "b", false, "x\n", &[1]).err(), Some(FsErrorCode::Conflict));
    }

    #[test]
    fn undo_entries_keep_their_budget() {
        let file = |n: usize| UndoFile {
            rel: "a".into(),
            old: vec![0; n],
            left: FileVersion { size: 0, mtime_ms: 0, tag: String::new(), sha256: None },
        };
        let root = RootId::from("r".to_string());
        let mut u = Undos::default();
        let first = u.keep(root.clone(), vec![file(10)]);
        for _ in 0..UNDO_ENTRIES {
            u.keep(root.clone(), vec![file(10)]);
        }
        assert_eq!(u.entries.len(), UNDO_ENTRIES);
        assert!(u.take(first).is_none(), "the oldest went first");
        let big = u.keep(root.clone(), vec![file(UNDO_TOTAL - 5)]);
        assert!(u.total() <= UNDO_TOTAL);
        assert_eq!(u.entries.len(), 1, "older entries make room");
        assert!(u.take(big).is_some());
        assert!(u.take(big).is_none(), "an entry is used up");
    }
}
