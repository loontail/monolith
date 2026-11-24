// The review queue's model (W4-03; ide-program W4-03, ide-layout §9): a chat's finished edits
// grouped by turn and file, each change one hunk of the CLI's own patch (W2-09's
// `structuredPatch`), and the pure text work behind Keep, Revert and the editor's marks.
// Pure functions over plain data: nothing here reads or writes a file. `review.svelte.ts`
// keeps the user's decisions and does the reads and the version-checked writes.
//
// - **Changes.** An Edit's or a Write's hunks come from its structured result. Without one
//   (an older log, a hook-only chat) an Edit's or a MultiEdit's own strings stand in, found by
//   their text alone (`anywhere`): only a unique match counts. A file a Write created is one
//   change, reverted by moving the file to the Recycle Bin. NotebookEdits, cut patches and
//   writes without a patch can only be marked reviewed.
// - **Finding a change.** A hunk's new side (its context and added lines) is looked up in the
//   current text: the only match, or among several the one exactly where the patch put it.
//   Without a match, up to two context lines at each end may differ, as long as some context
//   is left and the match is the only one. Anything else is `stale`: later edits or the user
//   changed it. Nothing is guessed.
// - **Reverting** puts the hunk's old side in place of the new side it found. The context
//   lines keep their own line breaks; restored lines take the file's majority break (CRLF in
//   a file without breaks, ADR 0018).

import { editFacts, type Hunk, patchOf } from '$lib/chat/cards';
import type { StructuredResult } from '$lib/chat/events';
import type { Value } from '$lib/ipc/client';
import { normPath } from './agents';

/** The user's word on a change. No word: it waits in the queue. */
export type Decision = 'kept' | 'reverted';

export interface ReviewChange {
  /** `<tool use id>#<n>`: unique in its chat. */
  readonly id: string;
  readonly toolKey: string;
  /**
   * `hunk`: lines of a patch. `created`: a file a Write created (the hunk shows its text).
   * `opaque`: no patch to show or revert (only Mark reviewed).
   */
  readonly kind: 'hunk' | 'created' | 'opaque';
  readonly hunk: Hunk | null;
  /** The hunk has no line numbers (from the tool's own strings): found by its text only. */
  readonly anywhere: boolean;
  readonly added: number;
  readonly removed: number;
  /** A created file's text, as the Write wrote it (null when the log cut it). */
  readonly content: string | null;
  /** An `anywhere` change's own strings: found as text, not as lines. */
  readonly strings: { readonly old: string; readonly new: string } | null;
}

export interface ReviewFile {
  /** As the tool named it. */
  readonly path: string;
  /** `normPath(path)`. */
  readonly key: string;
  readonly changes: ReviewChange[];
  readonly added: number;
  readonly removed: number;
  /** A Write of this turn created it. */
  readonly created: boolean;
}

export interface ReviewTurn {
  /** The chat's turn number (0 for the first). */
  readonly turn: number;
  /** When its first edit started (ms). */
  readonly at: number;
  readonly files: ReviewFile[];
  readonly added: number;
  readonly removed: number;
}

/** The parts of a finished edit the queue reads (`ToolItem`). */
export interface EditLike {
  readonly key: string;
  readonly name: string;
  readonly input?: Value | unknown;
  readonly result?: { readonly structured?: StructuredResult | null } | null;
  readonly startedAt?: number;
  readonly turn?: number;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

const BREAKS = /\r\n|\n|\r/gu;
const LF = '\n';

/** A line of a patch without the `\r` a CRLF file's patch may carry. */
const bare = (line: string) => (line.endsWith('\r') ? line.slice(0, -1) : line);

/** Lines of a tool's string (an Edit's `old_string`), without their breaks. */
const linesOf = (s: string): string[] => (s === '' ? [] : s.split(/\r\n|\n|\r/u));

function counts(lines: readonly string[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of lines) {
    if (l.startsWith('+')) added++;
    else if (l.startsWith('-')) removed++;
  }
  return { added, removed };
}

function change(
  toolKey: string,
  n: number,
  kind: ReviewChange['kind'],
  hunk: Hunk | null,
  content: string | null = null,
  strings: ReviewChange['strings'] = null,
): ReviewChange {
  const c = hunk ? counts(hunk.lines) : { added: 0, removed: 0 };
  return { id: `${toolKey}#${n}`, toolKey, kind, hunk, anywhere: strings !== null, content, strings, ...c };
}

/** A change from an Edit's own strings: shown as the old lines, then the new ones. */
function stringChange(toolKey: string, n: number, oldString: string, newString: string): ReviewChange {
  const removed = linesOf(oldString).map((l) => `-${l}`);
  const added = linesOf(newString).map((l) => `+${l}`);
  const hunk = {
    oldStart: 0,
    oldLines: removed.length,
    newStart: 0,
    newLines: added.length,
    lines: [...removed, ...added],
  };
  return change(toolKey, n, 'hunk', hunk, null, { old: oldString, new: newString });
}

/** The file an edit names: its input's `file_path` or `notebook_path`, else its result's. */
export function editPath(edit: EditLike): string | null {
  const input = obj(edit.input);
  const fromInput = str(input?.file_path) ?? str(input?.notebook_path);
  if (fromInput?.trim()) return fromInput;
  const fromResult = str(obj(edit.result?.structured)?.filePath);
  return fromResult?.trim() ? fromResult : null;
}

/** One edit's changes, in its patch's order. */
export function editChanges(edit: EditLike): ReviewChange[] {
  const structured = edit.result?.structured ?? null;
  const facts = editFacts(structured);
  const input = obj(edit.input);
  if (facts?.created || (edit.name === 'Write' && !structured && input)) {
    // A created file (or a Write the log has no result shape for: shown, never reverted).
    const content = str(input?.content);
    const lines = content === null ? [] : linesOf(content.replace(/(\r\n|\n|\r)$/u, '')).map((l) => `+${l}`);
    const hunk = { oldStart: 0, oldLines: 0, newStart: 1, newLines: lines.length, lines };
    return [
      change(edit.key, 0, facts?.created ? 'created' : 'opaque', hunk, facts?.created ? content : null),
    ];
  }
  const hunks = patchOf(structured);
  if (hunks && !facts?.cut) return hunks.map((h, i) => change(edit.key, i, 'hunk', h));
  if (!structured && input && input.replace_all !== true) {
    if (edit.name === 'Edit') {
      const o = str(input.old_string);
      const n = str(input.new_string);
      if (o !== null && n !== null && o !== '' && n !== '') return [stringChange(edit.key, 0, o, n)];
    }
    if (edit.name === 'MultiEdit' && Array.isArray(input.edits)) {
      const parts = input.edits.map((e) => obj(e));
      const ok = parts.every((e) => e && e.replace_all !== true && str(e.old_string) && str(e.new_string));
      if (ok && parts.length > 0)
        return parts.map((e, i) =>
          stringChange(edit.key, i, str(e?.old_string) ?? '', str(e?.new_string) ?? ''),
        );
    }
  }
  return [change(edit.key, 0, 'opaque', null)];
}

/** A chat's finished edits by turn (newest first) and file (in the order first edited). */
export function buildTurns(edits: readonly EditLike[]): ReviewTurn[] {
  // Local bookkeeping inside a pure function.
  const turns = new Map<
    number,
    { at: number; files: Map<string, { path: string; changes: ReviewChange[]; created: boolean }> }
  >();
  for (const edit of edits) {
    const path = editPath(edit);
    if (!path) continue;
    const turn = edit.turn ?? 0;
    let t = turns.get(turn);
    if (!t) {
      t = { at: edit.startedAt ?? 0, files: new Map() };
      turns.set(turn, t);
    }
    const key = normPath(path);
    let f = t.files.get(key);
    if (!f) {
      f = { path, changes: [], created: false };
      t.files.set(key, f);
    }
    const list = editChanges(edit);
    if (list.some((c) => c.kind === 'created')) f.created = true;
    f.changes.push(...list);
  }
  const out: ReviewTurn[] = [];
  for (const [turn, t] of turns) {
    const files: ReviewFile[] = [...t.files].map(([key, f]) => {
      const added = f.changes.reduce((n, c) => n + c.added, 0);
      const removed = f.changes.reduce((n, c) => n + c.removed, 0);
      return { path: f.path, key, changes: f.changes, added, removed, created: f.created };
    });
    out.push({
      turn,
      at: t.at,
      files,
      added: files.reduce((n, f) => n + f.added, 0),
      removed: files.reduce((n, f) => n + f.removed, 0),
    });
  }
  return out.sort((a, b) => b.turn - a.turn);
}

// ---------------------------------------------------------------------------------------
// Text

/** A text as lines and their breaks; only the last line may have none (`''`). */
export interface Lines {
  text: string[];
  breaks: string[];
}

export function splitLines(s: string): Lines {
  const text: string[] = [];
  const breaks: string[] = [];
  const re = /\r\n|\n|\r/gu;
  let at = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    text.push(s.slice(at, m.index));
    breaks.push(m[0]);
    at = m.index + m[0].length;
  }
  if (at < s.length) {
    text.push(s.slice(at));
    breaks.push('');
  }
  return { text, breaks };
}

export function joinLines(l: Lines): string {
  let out = '';
  for (let i = 0; i < l.text.length; i++) out += (l.text[i] ?? '') + (l.breaks[i] ?? '');
  return out;
}

/** The file's most common line break; CRLF in a file without one (ADR 0018). */
export function majorityBreak(breaks: readonly string[]): string {
  let crlf = 0;
  let lf = 0;
  let cr = 0;
  for (const b of breaks) {
    if (b === '\r\n') crlf++;
    else if (b === '\n') lf++;
    else if (b === '\r') cr++;
  }
  if (crlf === 0 && lf === 0 && cr === 0) return '\r\n';
  return crlf >= lf && crlf >= cr ? '\r\n' : lf >= cr ? '\n' : '\r';
}

interface Side {
  /** Each row: its mark (' ', '-', '+') and its text. */
  rows: { mark: ' ' | '-' | '+'; text: string }[];
  /** Context rows before the first change and after the last. */
  lead: number;
  trail: number;
  /** "\ No newline at end of file" after the old side's last line. */
  oldNoEol: boolean;
  /** The same for the new side. */
  newNoEol: boolean;
}

function sides(hunk: Hunk): Side {
  const rows: Side['rows'] = [];
  let oldNoEol = false;
  let newNoEol = false;
  for (const raw of hunk.lines) {
    const mark = raw[0];
    if (mark === '\\') {
      const last = rows.at(-1);
      if (last && last.mark !== '+') oldNoEol = true;
      if (last && last.mark !== '-') newNoEol = true;
      continue;
    }
    const text = bare(raw.slice(1));
    rows.push({ mark: mark === '+' || mark === '-' ? mark : ' ', text });
  }
  let lead = 0;
  while (lead < rows.length && rows[lead]?.mark === ' ') lead++;
  let trail = 0;
  while (trail < rows.length - lead && rows[rows.length - 1 - trail]?.mark === ' ') trail++;
  return { rows, lead, trail, oldNoEol, newNoEol };
}

/** Where `needle` sits in `lines` (every match). */
function matches(lines: readonly string[], needle: readonly string[]): number[] {
  const n = needle.length;
  const found: number[] = [];
  if (n === 0) return found;
  for (let i = 0; i + n <= lines.length; i++) {
    let k = 0;
    while (k < n && lines[i + k] === needle[k]) k++;
    if (k === n) found.push(i);
  }
  return found;
}

/** Context lines left out at the start and the end, the fewest first. */
const FUZZ: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 0],
  [1, 1],
  [0, 2],
  [2, 0],
  [1, 2],
  [2, 1],
  [2, 2],
];

/** Where a change sits in a text: its rows (trimmed by the fuzz) and the first line. */
export interface Found {
  /** The first line of the change's new side in the text (0-based). */
  start: number;
  /** The rows that matched (the context trimmed by the fuzz). */
  rows: Side['rows'];
  /** The block ends at the text's last line. */
  atEnd: boolean;
  oldNoEol: boolean;
  newNoEol: boolean;
}

/** Finds a change's new side in `lines` (exactly, or with some context lines changed since). */
export function findChange(lines: readonly string[], c: ReviewChange): Found | null {
  if (c.kind !== 'hunk' || !c.hunk || c.strings) return null;
  const s = sides(c.hunk);
  if (s.rows.length === s.lead) return null;
  const needleOf = (rows: Side['rows']) => rows.filter((r) => r.mark !== '-').map((r) => r.text);
  const at = (start: number, rows: Side['rows'], size: number): Found => ({
    start,
    rows,
    atEnd: start + size === lines.length,
    oldNoEol: s.oldNoEol,
    newNoEol: s.newNoEol,
  });
  const needle = needleOf(s.rows);
  // A pure deletion without context: only an empty text has nowhere else to be.
  if (needle.length === 0) return lines.length === 0 ? at(0, s.rows, 0) : null;
  const exact = matches(lines, needle);
  if (exact.length > 0) {
    const want = c.hunk.newStart - 1;
    const start = exact.length === 1 ? exact[0] : exact.find((i) => i === want);
    return start === undefined ? null : at(start, s.rows, needle.length);
  }
  // A deletion is only its context: every line of it must be there.
  if (!s.rows.some((r) => r.mark === '+')) return null;
  for (const [dl, dt] of FUZZ) {
    if (dl > s.lead || dt > s.trail || dl + dt >= s.lead + s.trail) continue;
    const rows = s.rows.slice(dl, s.rows.length - dt);
    const part = needleOf(rows);
    const found = matches(lines, part);
    if (found.length > 1) return null;
    if (found.length === 1) return at(found[0] as number, rows, part.length);
  }
  return null;
}

/** The only place `needle` occurs in `hay`, or null (none, or more than one). */
function uniqueIndex(hay: string, needle: string): number | null {
  if (!needle) return null;
  const at = hay.indexOf(needle);
  if (at < 0 || hay.indexOf(needle, at + 1) >= 0) return null;
  return at;
}

/** An Edit's strings with the line breaks of the text they are looked up in. */
const withBreaks = (s: string, eol: string) => s.replace(BREAKS, eol);

/** Why a revert did not happen. */
export type RevertError = 'stale' | 'notRevertable';

/** The text with one change reverted, or why not. */
export function revertChange(text: Lines, c: ReviewChange): Lines | RevertError {
  if (c.kind !== 'hunk') return 'notRevertable';
  // Lines the CLI could not decode: what the file held before is not known.
  if (c.strings?.old.includes('\uFFFD') || c.hunk?.lines.some((l) => l[0] === '-' && l.includes('\uFFFD')))
    return 'notRevertable';
  if (c.strings) {
    // The Edit's own strings: its new text, found once, becomes its old text again.
    const eol = majorityBreak(text.breaks);
    const whole = joinLines(text);
    const now = withBreaks(c.strings.new, eol);
    const at = uniqueIndex(whole, now);
    if (at === null) return 'stale';
    return splitLines(whole.slice(0, at) + withBreaks(c.strings.old, eol) + whole.slice(at + now.length));
  }
  const found = findChange(text.text, c);
  if (!found) return 'stale';
  const eol = majorityBreak(text.breaks);
  const outText: string[] = [];
  const outBreaks: string[] = [];
  let at = found.start;
  for (const row of found.rows) {
    if (row.mark === '+') {
      at++;
      continue;
    }
    if (row.mark === ' ') {
      outText.push(text.text[at] ?? row.text);
      outBreaks.push(text.breaks[at] ?? eol);
      at++;
      continue;
    }
    outText.push(row.text);
    outBreaks.push(eol);
  }
  const end = at;
  const last = outBreaks.length - 1;
  // Only the file's last line may end without a break.
  for (let i = 0; i < last; i++) if (outBreaks[i] === '') outBreaks[i] = eol;
  if (found.atEnd && last >= 0) {
    // The text ends here: its final newline changes only where the hunk changed it.
    const had = text.breaks[end - 1] ?? '';
    outBreaks[last] = found.oldNoEol === found.newNoEol ? had : found.oldNoEol ? '' : had || eol;
  }
  return {
    text: [...text.text.slice(0, found.start), ...outText, ...text.text.slice(end)],
    breaks: [...text.breaks.slice(0, found.start), ...outBreaks, ...text.breaks.slice(end)],
  };
}

/** Reverts several changes of one file, the latest first; all of them or none. */
export function revertChanges(
  source: string,
  changes: readonly ReviewChange[],
): { text: string } | RevertError {
  let lines = splitLines(source);
  for (const c of [...changes].reverse()) {
    const next = revertChange(lines, c);
    if (typeof next === 'string') return next;
    lines = next;
  }
  return { text: joinLines(lines) };
}

/** Whether a created file's text is still the one the Write wrote (line breaks aside). */
export function sameCreated(disk: string, c: ReviewChange): boolean {
  if (c.kind !== 'created' || c.content === null) return false;
  const norm = (s: string) => s.replace(/\r\n|\r/gu, '\n').replace(/\n$/u, '');
  return norm(disk) === norm(c.content);
}

// ---------------------------------------------------------------------------------------
// The editor's marks

/** A change as the editor marks it, in the buffer's lines (0-based). */
export interface Placed {
  readonly id: string;
  /** The changed lines' range: first and one past the last (removed-only: both the spot). */
  readonly from: number;
  readonly to: number;
  /** Lines the change added. */
  readonly added: number[];
  /** Removed lines, each block shown above line `before` (`lines.length`: after the end). */
  readonly removed: { readonly before: number; readonly lines: string[] }[];
}

/** Places each change that is still in `lines`; the others are left out. */
export function placeChanges(lines: readonly string[], changes: readonly ReviewChange[]): Placed[] {
  const out: Placed[] = [];
  let joined: string | null = null;
  for (const c of changes) {
    if (c.strings) {
      joined ??= lines.join(LF);
      const at = uniqueIndex(joined, withBreaks(c.strings.new, LF));
      if (at === null) continue;
      const first = joined.slice(0, at).split(LF).length - 1;
      const count = linesOf(c.strings.new).length;
      const added = Array.from({ length: count }, (_, i) => first + i);
      const old = linesOf(c.strings.old);
      out.push({
        id: c.id,
        from: first,
        to: first + count,
        added,
        removed: old.length ? [{ before: first, lines: old }] : [],
      });
      continue;
    }
    const found = findChange(lines, c);
    if (!found) continue;
    let at = found.start;
    const added: number[] = [];
    const removed: { before: number; lines: string[] }[] = [];
    let from = -1;
    let to = -1;
    for (const row of found.rows) {
      if (row.mark === ' ') {
        at++;
        continue;
      }
      if (from < 0) from = at;
      if (row.mark === '+') {
        added.push(at);
        at++;
        to = at;
      } else {
        const last = removed.at(-1);
        if (last && last.before === at) last.lines.push(row.text);
        else removed.push({ before: at, lines: [row.text] });
        to = Math.max(to, at);
      }
    }
    out.push({ id: c.id, from, to: Math.max(from, to), added, removed });
  }
  return out;
}
