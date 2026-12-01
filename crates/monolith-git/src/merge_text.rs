//! A file in conflict as the merge tool shows it: the text git wrote into the work tree, cut into
//! what merged and its blocks of conflict markers, and where each block's two sides stand in the
//! whole texts of the sides. Pure.
//!
//! - Blocks are read as git writes them (`merge`, `diff3`, `zdiff3`): a block ends at the closing
//!   marker of its own length, so the longer markers of a nested conflict are its text.
//! - A block's current side is found in the current text by a line diff of that text with the work
//!   text that takes the current side everywhere; the incoming side the same way. What merged
//!   (with the other side's changes in it) is what the diff leaves out.
//! - Where a side is not found whole (somebody edited the file inside a block), both sides are
//!   rebuilt from the work text: what merged, with each block's own side ([`Cut::rebuilt`]).
//!
//! Lines are compared without their line breaks; each keeps its own break in the text it belongs
//! to, so carriage returns, a last line without one and trailing spaces stay as they were.

use std::collections::HashMap;
use std::ops::{Index, IndexMut, Range};
use std::time::{Duration, Instant};

/// How long the line diffs of one file may take; past it they settle for less, and a side that is
/// not found whole is rebuilt.
const BUDGET: Duration = Duration::from_secs(2);

/// Lines `[from, to)` of a text.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Span {
    pub from: usize,
    pub to: usize,
}

impl Span {
    pub fn len(&self) -> usize {
        self.to - self.from
    }

    pub fn is_empty(&self) -> bool {
        self.to == self.from
    }
}

/// A piece of the merged file, in order.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Piece {
    /// What merged (or what somebody wrote there), as the work text holds it, line breaks and all.
    Clean(String),
    /// A conflict: its lines in the current text and in the incoming one.
    Conflict { current: Span, incoming: Span },
}

/// What the tool shows: the two sides' texts and the merged file's pieces.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Cut {
    pub current: String,
    pub incoming: String,
    pub pieces: Vec<Piece>,
    /// The sides are not the versions given but what the work text holds of them.
    pub rebuilt: bool,
}

impl Cut {
    /// The conflicts, in order.
    pub fn conflicts(&self) -> impl Iterator<Item = (Span, Span)> + '_ {
        self.pieces.iter().filter_map(|p| match p {
            Piece::Conflict { current, incoming } => Some((*current, *incoming)),
            Piece::Clean(_) => None,
        })
    }
}

/// A block of conflict markers: the lines of its markers and of its two sides, in the work text.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Block {
    /// The opening marker's line.
    start: usize,
    /// The closing marker's line.
    end: usize,
    current: Span,
    incoming: Span,
}

/// The lines of a text, each with its line break (the last one may have none).
pub fn lines(text: &str) -> Vec<&str> {
    text.split_inclusive('\n').collect()
}

/// A line without its break.
fn key(line: &str) -> &str {
    let line = line.strip_suffix('\n').unwrap_or(line);
    line.strip_suffix('\r').unwrap_or(line)
}

/// A marker line of `ch`: seven or more of it, then the end of the line or a space and a label.
/// Its length.
fn marker(line: &str, ch: u8) -> Option<usize> {
    let bytes = line.as_bytes();
    let n = bytes.iter().take_while(|b| **b == ch).count();
    (n >= 7 && matches!(bytes.get(n), None | Some(b' '))).then_some(n)
}

/// The blocks of a text given as lines without their breaks, first to last. One that is not closed
/// is none.
fn blocks(keys: &[&str]) -> Vec<Block> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < keys.len() {
        let Some(size) = marker(keys[i], b'<') else {
            i += 1;
            continue;
        };
        let is = |j: usize, ch: u8| marker(keys[j], ch) == Some(size);
        let (mut base, mut middle, mut end) = (None, None, None);
        for j in i + 1..keys.len() {
            if middle.is_none() {
                if base.is_none() && is(j, b'|') {
                    base = Some(j);
                } else if is(j, b'=') {
                    middle = Some(j);
                } else if is(j, b'<') {
                    // Another opening marker of this length before the middle: this was no block.
                    break;
                }
            } else if is(j, b'>') {
                end = Some(j);
                break;
            } else if is(j, b'<') || is(j, b'=') {
                break;
            }
        }
        match (middle, end) {
            (Some(middle), Some(end)) => {
                out.push(Block {
                    start: i,
                    end,
                    current: Span { from: i + 1, to: base.unwrap_or(middle) },
                    incoming: Span { from: middle + 1, to: end },
                });
                i = end + 1;
            }
            _ => i += 1,
        }
    }
    out
}

/// True when the text holds a block of conflict markers.
pub fn has_blocks(text: &str) -> bool {
    let keys: Vec<&str> = lines(text).into_iter().map(key).collect();
    !blocks(&keys).is_empty()
}

/// The work text `work` cut into what merged and its conflicts, each found in `current` and
/// `incoming`, the sides' whole texts.
pub fn cut(work: &str, current: &str, incoming: &str) -> Cut {
    let lines = lines(work);
    let keys: Vec<&str> = lines.iter().map(|l| key(l)).collect();
    let found = blocks(&keys);
    let deadline = Instant::now() + BUDGET;
    let cur = locate(&keys, &found, current, |b| b.current, deadline);
    let inc = cur.as_ref().and_then(|_| locate(&keys, &found, incoming, |b| b.incoming, deadline));
    match (cur, inc) {
        (Some(cur), Some(inc)) => {
            let mut pieces = Vec::new();
            let mut at = 0;
            for ((b, c), i) in found.iter().zip(cur).zip(inc) {
                clean(&mut pieces, &lines[at..b.start]);
                pieces.push(Piece::Conflict { current: c, incoming: i });
                at = b.end + 1;
            }
            clean(&mut pieces, &lines[at..]);
            Cut { current: current.to_string(), incoming: incoming.to_string(), pieces, rebuilt: false }
        }
        _ => rebuild(&lines, &found),
    }
}

fn clean(pieces: &mut Vec<Piece>, lines: &[&str]) {
    if !lines.is_empty() {
        pieces.push(Piece::Clean(lines.concat()));
    }
}

/// Where each block's `side` stands in `text`; `None` when one is not found whole.
fn locate(
    work: &[&str],
    blocks: &[Block],
    text: &str,
    side: impl Fn(&Block) -> Span,
    deadline: Instant,
) -> Option<Vec<Span>> {
    // The work text with every block's side in its place, and where each block's lines start there.
    let mut taken: Vec<&str> = Vec::with_capacity(work.len());
    let mut starts = Vec::with_capacity(blocks.len());
    let mut at = 0;
    for b in blocks {
        taken.extend_from_slice(&work[at..b.start]);
        let s = side(b);
        starts.push(taken.len());
        taken.extend_from_slice(&work[s.from..s.to]);
        at = b.end + 1;
    }
    taken.extend_from_slice(&work[at..]);
    let own: Vec<&str> = lines(text).into_iter().map(key).collect();
    let mut ids: HashMap<&str, u32> = HashMap::new();
    let a = intern(&mut ids, &own);
    let b = intern(&mut ids, &taken);
    // The line of the side's text each line of `taken` is, where the diff pairs them.
    let mut of = vec![None; b.len()];
    for (i, j) in matches(&a, &b, deadline) {
        of[j] = Some(i);
    }
    blocks
        .iter()
        .zip(&starts)
        .map(|(block, &p)| {
            let n = side(block).len();
            if n > 0 {
                let first = of[p]?;
                (0..n).all(|k| of[p + k] == Some(first + k)).then_some(Span { from: first, to: first + n })
            } else {
                // Nothing of this side: it stands between the lines around it, which both have.
                let start = if p == 0 { 0 } else { of[p - 1]? + 1 };
                let after = if p == b.len() { start == a.len() } else { of[p] == Some(start) };
                after.then_some(Span { from: start, to: start })
            }
        })
        .collect()
}

/// Each line as a number, the same for the same text.
fn intern<'a>(ids: &mut HashMap<&'a str, u32>, lines: &[&'a str]) -> Vec<u32> {
    lines
        .iter()
        .map(|line| {
            let next = u32::try_from(ids.len()).unwrap_or(u32::MAX);
            *ids.entry(line).or_insert(next)
        })
        .collect()
}

/// Both sides as the work text holds them: what merged, with each block's own side.
fn rebuild(lines: &[&str], blocks: &[Block]) -> Cut {
    let (mut current, mut incoming) = (String::new(), String::new());
    let (mut c_at, mut i_at) = (0, 0);
    let mut pieces = Vec::new();
    let mut at = 0;
    for b in blocks {
        let merged = &lines[at..b.start];
        for text in [&mut current, &mut incoming] {
            text.push_str(&merged.concat());
        }
        c_at += merged.len();
        i_at += merged.len();
        clean(&mut pieces, merged);
        current.push_str(&lines[b.current.from..b.current.to].concat());
        incoming.push_str(&lines[b.incoming.from..b.incoming.to].concat());
        pieces.push(Piece::Conflict {
            current: Span { from: c_at, to: c_at + b.current.len() },
            incoming: Span { from: i_at, to: i_at + b.incoming.len() },
        });
        c_at += b.current.len();
        i_at += b.incoming.len();
        at = b.end + 1;
    }
    let rest = &lines[at..];
    for text in [&mut current, &mut incoming] {
        text.push_str(&rest.concat());
    }
    clean(&mut pieces, rest);
    Cut { current, incoming, pieces, rebuilt: true }
}

// ---- A line diff (Myers, in linear space) ----

/// Pairs of equal lines `(in a, in b)` in order, of a shortest edit from `a` to `b`. Past
/// `deadline` what is left counts as changed.
fn matches(a: &[u32], b: &[u32], deadline: Instant) -> Vec<(usize, usize)> {
    let most = max_d(a.len(), b.len());
    let (mut vf, mut vb) = (V::new(most), V::new(most));
    let mut out = Vec::new();
    conquer(a, 0..a.len(), b, 0..b.len(), &mut vf, &mut vb, deadline, &mut out);
    out
}

fn max_d(n: usize, m: usize) -> usize {
    (n + m).div_ceil(2) + 1
}

/// The furthest x on each diagonal, by diagonals from `-d` to `d`.
struct V {
    offset: isize,
    v: Vec<usize>,
}

impl V {
    fn new(most: usize) -> V {
        V { offset: isize::try_from(most).unwrap_or(isize::MAX), v: vec![0; 2 * most] }
    }

    fn at(&self, k: isize) -> usize {
        usize::try_from(k + self.offset).unwrap_or(0)
    }
}

impl Index<isize> for V {
    type Output = usize;

    fn index(&self, k: isize) -> &usize {
        &self.v[self.at(k)]
    }
}

impl IndexMut<isize> for V {
    fn index_mut(&mut self, k: isize) -> &mut usize {
        let at = self.at(k);
        &mut self.v[at]
    }
}

fn prefix(a: &[u32], b: &[u32]) -> usize {
    a.iter().zip(b).take_while(|(x, y)| x == y).count()
}

fn suffix(a: &[u32], b: &[u32]) -> usize {
    a.iter().rev().zip(b.iter().rev()).take_while(|(x, y)| x == y).count()
}

fn signed(n: usize) -> isize {
    isize::try_from(n).unwrap_or(isize::MAX)
}

#[allow(clippy::too_many_arguments)]
fn conquer(
    a: &[u32],
    mut ar: Range<usize>,
    b: &[u32],
    mut br: Range<usize>,
    vf: &mut V,
    vb: &mut V,
    deadline: Instant,
    out: &mut Vec<(usize, usize)>,
) {
    let head = prefix(&a[ar.clone()], &b[br.clone()]);
    out.extend((0..head).map(|k| (ar.start + k, br.start + k)));
    ar.start += head;
    br.start += head;
    let tail = suffix(&a[ar.clone()], &b[br.clone()]);
    ar.end -= tail;
    br.end -= tail;
    if !ar.is_empty()
        && !br.is_empty()
        && let Some((x, y)) = middle_snake(a, ar.clone(), b, br.clone(), vf, vb, deadline)
    {
        conquer(a, ar.start..x, b, br.start..y, vf, vb, deadline, out);
        conquer(a, x..ar.end, b, y..br.end, vf, vb, deadline, out);
    }
    out.extend((0..tail).map(|k| (ar.end + k, br.end + k)));
}

/// Where the middle snake of the shortest edit of `a[ar]` into `b[br]` starts; `None` past the
/// deadline.
fn middle_snake(
    a: &[u32],
    ar: Range<usize>,
    b: &[u32],
    br: Range<usize>,
    vf: &mut V,
    vb: &mut V,
    deadline: Instant,
) -> Option<(usize, usize)> {
    let (n, m) = (ar.len(), br.len());
    let delta = signed(n) - signed(m);
    let odd = delta & 1 == 1;
    vf[1] = 0;
    vb[1] = 0;
    for d in 0..signed(max_d(n, m)) {
        if Instant::now() > deadline {
            return None;
        }
        // Forward.
        let mut k = d;
        while k >= -d {
            let mut x = if k == -d || (k != d && vf[k - 1] < vf[k + 1]) { vf[k + 1] } else { vf[k - 1] + 1 };
            let y = (signed(x) - k).cast_unsigned();
            let (x0, y0) = (x, y);
            if x < n && y < m {
                x += prefix(&a[ar.start + x..ar.end], &b[br.start + y..br.end]);
            }
            vf[k] = x;
            if odd && (k - delta).abs() < d && vf[k] + vb[-(k - delta)] >= n {
                return Some((x0 + ar.start, y0 + br.start));
            }
            k -= 2;
        }
        // Backward.
        let mut k = d;
        while k >= -d {
            let mut x = if k == -d || (k != d && vb[k - 1] < vb[k + 1]) { vb[k + 1] } else { vb[k - 1] + 1 };
            let mut y = (signed(x) - k).cast_unsigned();
            if x < n && y < m {
                let back = suffix(&a[ar.start..ar.start + n - x], &b[br.start..br.start + m - y]);
                x += back;
                y += back;
            }
            vb[k] = x;
            if !odd && (k - delta).abs() <= d && vb[k] + vf[-(k - delta)] >= n {
                return Some((n - x + ar.start, m - y + br.start));
            }
            k -= 2;
        }
    }
    None
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    /// The merged file with every conflict taken from one side, as `git merge-file --ours`
    /// (`--theirs`) writes it.
    pub(crate) fn taken(cut: &Cut, current: bool) -> String {
        let text = if current { &cut.current } else { &cut.incoming };
        let lines = lines(text);
        cut.pieces
            .iter()
            .map(|p| match p {
                Piece::Clean(t) => t.clone(),
                Piece::Conflict { current: c, incoming: i } => {
                    let s = if current { c } else { i };
                    lines[s.from..s.to].concat()
                }
            })
            .collect()
    }

    fn diff(a: &[u32], b: &[u32]) -> Vec<(usize, usize)> {
        matches(a, b, Instant::now() + BUDGET)
    }

    #[test]
    fn the_diff_pairs_a_longest_common_run() {
        assert_eq!(diff(&[1, 2, 3], &[1, 2, 3]), [(0, 0), (1, 1), (2, 2)]);
        assert_eq!(diff(&[1, 2, 3], &[1, 3]), [(0, 0), (2, 1)]);
        assert_eq!(diff(&[], &[1]), []);
        // abcabba against cbabac: the paper's example, an edit of five.
        let lcs = diff(&[1, 2, 3, 1, 2, 2, 1], &[3, 2, 1, 2, 1, 3]);
        assert_eq!(lcs.len(), 4);
        assert!(lcs.windows(2).all(|w| w[0].0 < w[1].0 && w[0].1 < w[1].1));
        // A long text with a few lines changed.
        let a: Vec<u32> = (0..5000).collect();
        let mut b = a.clone();
        b[10] = 9999;
        b.insert(3000, 7777);
        b.remove(4000);
        assert_eq!(diff(&a, &b).len(), 4998);
        // Past the deadline what is left counts as changed, and what was paired is still a run.
        let late = matches(&[1, 2, 3, 4], &[4, 3, 2, 1, 9], Instant::now() - Duration::from_secs(1));
        assert!(late.windows(2).all(|w| w[0].0 < w[1].0 && w[0].1 < w[1].1));
    }

    const CURRENT: &str = "use x;\nfn a() {\n    one();\n}\nfn b() {}\nfn c() {\n    mine();\n}\n";
    const INCOMING: &str = "use x;\nuse y;\nfn a() {\n    two();\n}\nfn b() {}\nfn c() {\n    theirs();\n}\n";
    /// As git writes their merge: `use y;` merged, two blocks.
    const WORK: &str = "use x;\nuse y;\nfn a() {\n<<<<<<< HEAD\n    one();\n=======\n    two();\n>>>>>>> side\n}\nfn b() {}\nfn c() {\n<<<<<<< HEAD\n    mine();\n=======\n    theirs();\n>>>>>>> side\n}\n";

    #[test]
    fn blocks_are_found_in_both_sides_and_what_merged_stays_as_it_is() {
        let cut = cut(WORK, CURRENT, INCOMING);
        assert!(!cut.rebuilt);
        let conflicts: Vec<(Span, Span)> = cut.conflicts().collect();
        assert_eq!(
            conflicts,
            [(Span { from: 2, to: 3 }, Span { from: 3, to: 4 }), (Span { from: 6, to: 7 }, Span { from: 7, to: 8 })]
        );
        assert_eq!(cut.pieces[0], Piece::Clean("use x;\nuse y;\nfn a() {\n".into()));
        assert_eq!(taken(&cut, true), "use x;\nuse y;\nfn a() {\n    one();\n}\nfn b() {}\nfn c() {\n    mine();\n}\n");
        assert_eq!(taken(&cut, false), INCOMING);
    }

    #[test]
    fn a_base_a_longer_marker_and_an_empty_side() {
        let work = "a\n<<<<<<<< HEAD\n<<<<<<< x\nm\n|||||||| base\nb\n========\n>>>>>>>> side\nz\n";
        let cut = cut(work, "a\n<<<<<<< x\nm\nz\n", "a\nz\n");
        assert!(!cut.rebuilt, "{cut:?}");
        assert_eq!(cut.conflicts().collect::<Vec<_>>(), [(Span { from: 1, to: 3 }, Span { from: 1, to: 1 })]);
        assert_eq!(taken(&cut, false), "a\nz\n");
        // A block that is not closed is text.
        assert_eq!(cut_of("a\n<<<<<<< HEAD\nb\n=======\n"), 0);
        assert!(!has_blocks("<<<<<<< x\n=======\n") && has_blocks(WORK));
    }

    fn cut_of(work: &str) -> usize {
        cut(work, work, work).conflicts().count()
    }

    #[test]
    fn line_breaks_and_a_last_line_without_one_stay_with_their_text() {
        let crlf = |s: &str| s.replace('\n', "\r\n");
        let cut = cut(&crlf(WORK), &crlf(CURRENT), &crlf(INCOMING));
        assert!(!cut.rebuilt);
        assert_eq!(taken(&cut, false), crlf(INCOMING));
        // A side that ends without a line break: git writes one before the next marker.
        let work = "a\n<<<<<<< HEAD\nend\n=======\nEND\n>>>>>>> side\n";
        let cut = super::cut(work, "a\nend", "a\nEND\n");
        assert!(!cut.rebuilt);
        assert_eq!((taken(&cut, true), taken(&cut, false)), ("a\nend".into(), "a\nEND\n".into()));
    }

    #[test]
    fn a_block_edited_by_hand_rebuilds_the_sides_from_the_file() {
        let edited = WORK.replace("    mine();", "    mine(1);");
        let cut = cut(&edited, CURRENT, INCOMING);
        assert!(cut.rebuilt);
        assert_eq!(cut.conflicts().count(), 2);
        assert!(cut.current.contains("    mine(1);\n") && cut.incoming.contains("use y;\n"));
        let mine = "use x;\nuse y;\nfn a() {\n    one();\n}\nfn b() {}\nfn c() {\n    mine(1);\n}\n";
        assert_eq!(taken(&cut, true), mine);
        // No markers: one piece, the file.
        let plain = super::cut("x\n", "x\n", "y\n");
        assert_eq!((plain.pieces, plain.rebuilt), (vec![Piece::Clean("x\n".into())], false));
    }
}
