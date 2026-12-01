// DEV ONLY. What the Git mocks know of single files: a
// file's change as one sequence of unchanged, removed and added lines, each changed line unstaged, staged
// or discarded, so the diffs of the work tree, the index and HEAD, and staging, unstaging and discarding
// lines, behave as git's do. Also who wrote the lines, a file's history, conflict texts and the bytes of
// two pictures. Names and texts are made up.

import type {
  BlamePart,
  BlameRun,
  BlameView,
  ChangeEntry,
  ConflictView,
  DiffLine,
  DiffSource,
  FileDiff,
  HistoryPage,
  MergePiece,
  MergeText,
  Picks,
} from '$lib/git/api';
import { REFERENCE_TREES } from './referenceFiles';

type ItemState = 'unstaged' | 'staged' | 'gone';

interface Item {
  readonly kind: 'context' | 'del' | 'add';
  readonly text: string;
  state: ItemState;
}

interface FileModel {
  /** The number of its first line on every side: what comes before is the same everywhere. */
  readonly start: number;
  readonly items: Item[];
  /** Git does not know it: everything is added. */
  untracked: boolean;
}

/** A side of a file: the last commit, the index, the work tree. */
type Side = 'head' | 'index' | 'work';

const has: Readonly<Record<Side, (item: Item) => boolean>> = {
  head: (i) => i.kind !== 'add',
  index: (i) => i.kind === 'context' || (i.kind === 'del' ? i.state !== 'staged' : i.state === 'staged'),
  work: (i) => i.kind === 'context' || (i.kind === 'del' ? i.state === 'gone' : i.state !== 'gone'),
};

const ctx = (text: string): Item => ({ kind: 'context', text, state: 'unstaged' });
const del = (text: string): Item => ({ kind: 'del', text, state: 'unstaged' });
const add = (text: string): Item => ({ kind: 'add', text, state: 'unstaged' });

/** The drawn change of session.rs (`gitd`, `chd`): two lines went, four came. */
const SESSION = (): FileModel => ({
  start: 88,
  untracked: false,
  items: [
    ctx('pub fn resize(&self, cols: u16, rows: u16) {'),
    del('    self.pty.resize(cols, rows);'),
    add('    let (cols, rows) = size_for(cols, rows);'),
    add('    self.last_size.store(pack(cols, rows));'),
    add('    self.pty.resize(cols, rows);'),
    ctx('}'),
    ctx(''),
    ctx('pub fn replay(&self) -> Replay {'),
    del('    Replay::new(&self.ring)'),
    add('    Replay::sized(&self.ring, self.last_size.load())'),
    ctx('}'),
  ],
});

/**
 * The change of session.rs as code of every kind (`git-diff-code`): a doc comment, a comment and a
 * string over two lines each, numbers, primitive types, a comment and strings added.
 */
const CODE = (): FileModel => ({
  start: 1,
  untracked: false,
  items: [
    ctx('/// A console of the runtime, and the size it was last given.'),
    ctx('pub struct Session {'),
    ctx('    pty: Pty,'),
    del('    ring: Ring,'),
    add('    ring: Ring<u8>,'),
    add('    last_size: AtomicU32,'),
    ctx('}'),
    ctx(''),
    ctx('/* The limits a console is held to:'),
    ctx('   wider or taller ones are clamped, never refused. */'),
    del('const MAX_COLS: u16 = 500;'),
    add('const MAX_COLS: u16 = 1000;'),
    ctx('const MAX_ROWS: u16 = 500;'),
    ctx('const HELP: &str = "resize: the size is clamped'),
    ctx('to the limits above";'),
    ctx(''),
    ctx('pub fn size_for(cols: u16, rows: u16) -> (u16, u16) {'),
    del('    (cols, rows)'),
    add('    // Zero would hang the console: one at least.'),
    add('    (cols.clamp(1, MAX_COLS), rows.clamp(1, MAX_ROWS))'),
    ctx('}'),
    ctx(''),
    ctx('#[test]'),
    ctx('fn clamps() {'),
    del('    assert_eq!(size_for(2000, 3), (500, 3), "too wide");'),
    add('    assert_eq!(size_for(2000, 0), (1000, 1), "too wide, and no rows");'),
    ctx('}'),
  ],
});

/** A whole file with two changes far apart: its unchanged runs fold. */
const LIB_RS = (): FileModel => {
  const items: Item[] = [];
  for (let i = 1; i <= 120; i++) {
    if (i === 30) items.push(del('pub use session::Session;'), add('pub use session::{size_for, Session};'));
    else if (i === 90) {
      items.push(add('/// The size every console starts with.'));
      for (let k = 0; k < 9; k++) items.push(add(`pub const START_${k}: (u16, u16) = (80, ${24 + k});`));
    } else items.push(ctx(i % 7 === 0 ? '' : `// ${i}: the pseudo console's part of the crate`));
  }
  return { start: 1, items, untracked: false };
};

/** A new file: all of it added. */
const RESIZE_RS = (): FileModel => {
  const text = (REFERENCE_TREES.atlas?.['crates/runtime/tests/resize.rs'] ?? '#[test]\nfn clamps() {}\n')
    .replace(/\n$/u, '')
    .split('\n');
  return { start: 1, items: text.map(add), untracked: true };
};

const README = (): FileModel => ({
  start: 1,
  untracked: false,
  items: [
    ctx('# atlas'),
    del('A runtime for consoles.'),
    add('A runtime for pseudo consoles, with one clamp for every size.'),
    ctx(''),
    del('Build with cargo.'),
    add('Build with `cargo build`, test with `cargo test -p runtime`.'),
  ].map((item) => ({ ...item, state: item.kind === 'context' ? 'unstaged' : 'staged' })),
});

/**
 * 20 000 lines with a change every seven, so no run of them folds, some of them long: what the windowing
 * has to keep up with.
 */
const BIG = (): FileModel => {
  const items: Item[] = [];
  for (let i = 0; items.length < 20_000; i++) {
    if (i % 7 === 3) {
      items.push(del(`    let value_${i} = compute(${i});`));
      items.push(add(`    let value_${i} = compute(${i}).clamp(0, ${i * 3}); // ${'wide '.repeat(i % 50)}`));
    } else items.push(ctx(`    step(${i}); // the ${i}th line of a long generated file`));
  }
  return { start: 1, items, untracked: false };
};

/** A side's line of the model: what it is in a diff, and its numbers. */
interface Shown {
  readonly item: number;
  readonly line: DiffLine;
}

/** The diff of a model from one side to another, every line of it. */
function shown(model: FileModel, from: Side, to: Side): Shown[] {
  const out: Shown[] = [];
  let [old, now] = [model.start, model.start];
  model.items.forEach((item, i) => {
    const [a, b] = [has[from](item), has[to](item)];
    if (a && b)
      out.push({
        item: i,
        line: { kind: 'context', old: old++, new: now++, text: item.text, noNewline: false },
      });
    else if (a)
      out.push({ item: i, line: { kind: 'del', old: old++, new: null, text: item.text, noNewline: false } });
    else if (b)
      out.push({ item: i, line: { kind: 'add', old: null, new: now++, text: item.text, noNewline: false } });
  });
  return out;
}

/** The sides a diff compares. */
function sidesOf(source: DiffSource): [Side, Side] {
  switch (source.kind) {
    case 'staged':
      return ['head', 'index'];
    case 'unstaged':
    case 'untracked':
      return ['index', 'work'];
    default:
      return ['head', 'work'];
  }
}

/** What stands for the changed lines: the same as long as the same lines are changed. */
function revOf(lines: readonly DiffLine[]): string {
  let h = 0x811c9dc5;
  for (const l of lines) {
    if (l.kind === 'context') continue;
    for (const ch of `${l.kind}${l.old}:${l.new}:${l.text}\n`)
      h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** The pieces of a diff with three unchanged lines around each change, as git cuts them. */
function hunksOf(lines: readonly DiffLine[], context: number): FileDiff['hunks'] {
  const changed = lines.map((l, i) => (l.kind === 'context' ? -1 : i)).filter((i) => i >= 0);
  if (changed.length === 0) return [];
  const keep = new Set<number>();
  for (const i of changed)
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) keep.add(k);
  const hunks: FileDiff['hunks'] = [];
  let current: DiffLine[] = [];
  let last = -2;
  for (const i of [...keep].sort((a, b) => a - b)) {
    if (i !== last + 1 && current.length > 0) {
      hunks.push(hunk(current));
      current = [];
    }
    const line = lines[i];
    if (line) current.push(line);
    last = i;
  }
  if (current.length > 0) hunks.push(hunk(current));
  return hunks;
}

function hunk(lines: DiffLine[]): FileDiff['hunks'][number] {
  const first = lines[0];
  return {
    oldStart: first?.old ?? lines.find((l) => l.old !== null)?.old ?? 0,
    newStart: first?.new ?? lines.find((l) => l.new !== null)?.new ?? 0,
    section: '',
    lines,
  };
}

const plainDiff = (path: string, over: Partial<FileDiff> = {}): FileDiff => ({
  path,
  from: null,
  what: 'empty',
  rev: '',
  hunks: [],
  truncated: false,
  oldMode: null,
  newMode: null,
  oldSize: null,
  newSize: null,
  submodule: null,
  image: false,
  ...over,
});

const PNG_OLD =
  'iVBORw0KGgoAAAANSUhEUgAAADAAAAAgCAYAAABU1PscAAAAN0lEQVR42u3PMQ0AAAgDMHyiDa1DAydJjwpo9SSflYCAgICAgICAgICAgICAgICAgICAgIDA1QL838UA8MnpSAAAAABJRU5ErkJggg==';
const PNG_NEW =
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAAAoCAYAAABOzvzpAAAAS0lEQVR42u3QMQEAAAQAMMWkVUYUMfRgxwosprI/CwECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIOCuBa2moXiucpu1AAAAAElFTkSuQmCC';
const bytes = (b64: string): ArrayBuffer => {
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out.buffer;
};

/**
 * A file of the merge in parts: lines both sides have, lines only the incoming side changed (merged
 * cleanly: the output has `now`, A still `was`), and conflicts of the two.
 */
type Part =
  | { readonly same: readonly string[] }
  | { readonly was: readonly string[]; readonly now: readonly string[] }
  | { readonly a: readonly string[]; readonly b: readonly string[] };

/** session.rs: three conflicts, and a line that merged from the incoming side. */
const SESSION_PARTS: readonly Part[] = [
  { same: ['use std::sync::Arc;', ''] },
  { was: ['use crate::ring::Ring;'], now: ['use crate::ring::{Ring, Replay};'] },
  { same: ['', 'impl Session {', '    pub fn resize(&self, cols: u16, rows: u16) {'] },
  {
    a: [
      '        let (cols, rows) = size_for(cols, rows);',
      '        self.last_size.store(pack(cols, rows));',
    ],
    b: ['        let (cols, rows) = clamp_size(cols, rows);'],
  },
  { same: ['        self.pty.resize(cols, rows);', '    }', '', '    pub fn replay(&self) -> Replay {'] },
  {
    a: ['        Replay::sized(&self.ring, self.last_size.load())'],
    b: ['        Replay::new(&self.ring).with_size(self.size())'],
  },
  { same: ['    }', '', '    pub fn close(&self) {', '        self.pty.kill();'] },
  {
    a: ['        self.ring.clear();', '        self.closed.store(true);'],
    b: ['        self.closed.store(true);', '        self.events.send(Event::Closed);'],
  },
  { same: ['    }', '}'] },
];

/** lifecycle.rs: two conflicts. */
const LIFECYCLE_PARTS: readonly Part[] = [
  { same: ['/// How long a program may take to end by itself.'] },
  {
    a: ['pub const GRACE: Duration = Duration::from_secs(2);'],
    b: ['pub const GRACE: Duration = Duration::from_millis(1500);'],
  },
  { same: ['', '#[derive(Clone, Copy, Debug, PartialEq, Eq)]', 'pub struct Exit {'] },
  { a: ['    pub code: i32,'], b: ['    pub code: u32,'] },
  { same: ['    pub forced: bool,', '}'] },
];

/** README.md: one conflict. */
const README_PARTS: readonly Part[] = [
  { same: ['# atlas', ''] },
  {
    a: ['A runtime for pseudo consoles, with one clamp for every size.'],
    b: ['A runtime for consoles, and their sizes.'],
  },
];

/** A file of the merge with markers in it, by its name. */
const CONFLICTS: Readonly<Record<string, readonly Part[]>> = {
  'session.rs': SESSION_PARTS,
  'lifecycle.rs': LIFECYCLE_PARTS,
  'README.md': README_PARTS,
};

/** What the merge tool gets of a file in parts, as the core cuts it. */
function mergeOf(parts: readonly Part[]): MergeText {
  const a: string[] = [];
  const b: string[] = [];
  const pieces: MergePiece[] = [];
  let clean: string[] = [];
  const text = (lines: readonly string[]) => lines.map((l) => `${l}\n`).join('');
  const flush = () => {
    if (clean.length > 0) pieces.push({ kind: 'clean', text: text(clean) });
    clean = [];
  };
  for (const part of parts) {
    if ('same' in part) {
      a.push(...part.same);
      b.push(...part.same);
      clean.push(...part.same);
    } else if ('now' in part) {
      a.push(...part.was);
      b.push(...part.now);
      clean.push(...part.now);
    } else {
      flush();
      const current = { from: a.length, to: a.length + part.a.length };
      const incoming = { from: b.length, to: b.length + part.b.length };
      pieces.push({ kind: 'conflict', current, incoming });
      a.push(...part.a);
      b.push(...part.b);
    }
  }
  flush();
  return { current: text(a), incoming: text(b), pieces, rebuilt: false };
}
const IMAGE_NAME = /\.(png|jpe?g|gif|webp)$/iu;
const BINARY_NAME = /\.(png|jpe?g|gif|webp|bin)$/iu;

/**
 * A blame as git tells it with `--incremental`: each commit with its runs of lines, in the blame's
 * order (the newest first).
 */
export function blameParts(blame: BlameView): BlamePart[] {
  return blame.commits.map((commit, at) => {
    const runs: BlameRun[] = [];
    blame.lines.forEach((of, line) => {
      if (of !== at) return;
      const last = runs.at(-1);
      if (last && last.line + last.count === line) last.count++;
      else runs.push({ line, count: 1, commit: at });
    });
    return { commits: [commit], runs };
  });
}

export class MockFiles {
  readonly #models = new Map<string, FileModel>();
  /** What a resolved conflict's file holds now. */
  readonly #resolved = new Map<string, string>();
  /** How often a conflict's file was written: its version. */
  readonly #writes = new Map<string, number>();
  readonly #big: boolean;
  readonly #code: boolean;

  constructor(flags: ReadonlySet<string>) {
    this.#big = flags.has('git-diff-big');
    this.#code = flags.has('git-diff-code');
  }

  #model(repo: string, path: string): FileModel | null {
    const key = `${repo}:${path}`;
    let model = this.#models.get(key);
    if (!model) {
      const make =
        repo !== 'atlas'
          ? null
          : path.endsWith('session.rs')
            ? this.#big
              ? BIG
              : this.#code
                ? CODE
                : SESSION
            : path === 'crates/pty/src/lib.rs'
              ? LIB_RS
              : path === 'crates/runtime/tests/resize.rs'
                ? RESIZE_RS
                : path === 'README.md'
                  ? README
                  : null;
      if (!make) return null;
      model = make();
      this.#models.set(key, model);
    }
    return model;
  }

  /** A file's diff; a file without a model has a small change of its own. */
  diff(repo: string, source: DiffSource, context: number | null, image: boolean): FileDiff {
    const { path } = source;
    if (image)
      return plainDiff(path, {
        what: 'binary',
        image: true,
        rev: 'img',
        oldSize: source.kind === 'untracked' ? null : 112,
        newSize: 132,
      });
    if (path.endsWith('.bin'))
      return plainDiff(path, { what: 'binary', rev: 'bin', oldSize: 4096, newSize: 4100 });
    if (path.endsWith('.credentials.json')) return plainDiff(path, { what: 'protected' });
    if (source.kind === 'commit' || source.kind === 'range' || source.kind === 'stash')
      return this.#small(path, `${source.kind}`);
    const model = this.#model(repo, path);
    if (!model) return this.#small(path, 'work');
    const [from, to] = sidesOf(source);
    const lines = shown(model, from, to).map((s) => s.line);
    const rev = revOf(lines);
    if (!lines.some((l) => l.kind !== 'context')) return plainDiff(path, { rev });
    const whole = context !== null && context >= 1_000;
    return plainDiff(path, { what: 'text', rev, hunks: whole ? [hunk(lines)] : hunksOf(lines, 3) });
  }

  #small(path: string, seed: string): FileDiff {
    const name = path.split('/').at(-1) ?? '';
    const lines: DiffLine[] = [
      { kind: 'context', old: 1, new: 1, text: `// ${name}`, noNewline: false },
      { kind: 'del', old: 2, new: null, text: 'let before = 1;', noNewline: false },
      { kind: 'add', old: null, new: 2, text: 'let after = 2;', noNewline: false },
      { kind: 'context', old: 3, new: 3, text: '', noNewline: false },
    ];
    return plainDiff(path, { what: 'text', rev: `${seed}-r1`, hunks: [hunk(lines)] });
  }

  /** The lines a diff was read with are not the ones there now. */
  stale(repo: string, source: DiffSource, rev: string): boolean {
    const model = this.#model(repo, source.path);
    if (!model) return false;
    const [from, to] = sidesOf(source);
    return revOf(shown(model, from, to).map((s) => s.line)) !== rev;
  }

  /**
   * Stages, unstages or discards lines of a diff that was shown; 'stale' when the lines are others now,
   * null when the file has no model (it is moved as a whole).
   */
  lines(
    repo: string,
    op: 'stageLines' | 'unstageLines' | 'discardLines',
    source: DiffSource,
    rev: string,
    picks: Picks,
  ): 'stale' | 'done' | null {
    const model = this.#model(repo, source.path);
    if (!model) return null;
    const [from, to] = sidesOf(source);
    const all = shown(model, from, to);
    if (revOf(all.map((s) => s.line)) !== rev) return 'stale';
    const picked = all.filter(
      ({ line }) =>
        (line.kind === 'del' && line.old !== null && picks.old.includes(line.old)) ||
        (line.kind === 'add' && line.new !== null && picks.new.includes(line.new)),
    );
    const next: ItemState = op === 'stageLines' ? 'staged' : op === 'unstageLines' ? 'unstaged' : 'gone';
    for (const { item } of picked) {
      const it = model.items[item];
      if (it) it.state = next;
    }
    if (op === 'stageLines') model.untracked = false;
    return 'done';
  }

  /** The entries of a file with a model, as git would list them now; null: no model. */
  entries(repo: string, path: string, like: ChangeEntry): ChangeEntry[] | null {
    const model = this.#model(repo, path);
    if (!model) return null;
    const count = (from: Side, to: Side) => {
      const lines = shown(model, from, to).map((s) => s.line);
      return {
        added: lines.filter((l) => l.kind === 'add').length,
        removed: lines.filter((l) => l.kind === 'del').length,
      };
    };
    const out: ChangeEntry[] = [];
    const staged = count('head', 'index');
    const unstaged = count('index', 'work');
    const inHead = model.items.some((i) => i.kind !== 'add');
    if (staged.added + staged.removed > 0)
      out.push({ ...like, group: 'staged', untracked: false, letter: inHead ? 'M' : 'A', ...staged });
    if (unstaged.added + unstaged.removed > 0)
      out.push({
        ...like,
        group: 'unstaged',
        untracked: model.untracked,
        letter: model.untracked ? 'A' : 'M',
        ...unstaged,
      });
    return out;
  }

  /** Whole files of a model move between the index and the work tree. */
  move(repo: string, path: string, to: 'staged' | 'unstaged'): void {
    const model = this.#model(repo, path);
    if (!model) return;
    for (const item of model.items)
      if (item.kind !== 'context' && item.state !== 'gone')
        item.state = to === 'staged' ? 'staged' : 'unstaged';
    if (to === 'staged') model.untracked = false;
  }

  /** A side's bytes: pictures as PNG, text as UTF-8. */
  blob(repo: string, path: string, side: 'head' | 'index' | 'commit'): ArrayBuffer | null {
    if (/\.(png|jpe?g|gif|webp|svg)$/iu.test(path)) return bytes(side === 'index' ? PNG_NEW : PNG_OLD);
    const text = REFERENCE_TREES.atlas?.[path];
    if (repo !== 'atlas' || typeof text !== 'string') return null;
    return new TextEncoder().encode(text).buffer as ArrayBuffer;
  }

  /**
   * Who wrote the lines of a file: runs of commits of its history from the first of `commits` (the
   * newest ones and the one that made it), the changed lines not committed.
   */
  blame(
    repo: string,
    path: string,
    commits: readonly {
      id: string;
      parents: readonly string[];
      author: { name: string; email: string };
      at: number;
      subject: string;
    }[],
  ): BlameView | null {
    if (repo !== 'atlas' || commits.length === 0) return null;
    const text = REFERENCE_TREES.atlas?.[path];
    // Git blames a committed picture or build as well, as one "line": its text is what says no.
    if (typeof text !== 'string' && BINARY_NAME.test(path)) {
      const [first] = commits;
      if (!first) return null;
      const commit = { id: first.id, author: first.author, time: first.at, summary: first.subject };
      return { commits: [{ ...commit, uncommitted: false }], lines: [0], truncated: false };
    }
    if (typeof text !== 'string') return null;
    const count = text.replace(/\n$/u, '').split('\n').length;
    // The newest commit, the newest of another author, one of the middle and the one that made it.
    const own = this.history(path, commits, commits[0]?.id ?? null, 0).rows.filter(
      (r) => r.parents.length < 2,
    );
    const other = own.findIndex((r) => r.author.email !== own[0]?.author.email);
    const picks = [...new Set([0, other, Math.floor(own.length / 2), own.length - 1])];
    const used = picks.flatMap((i) => own[i] ?? []);
    if (used.length === 0) return null;
    const runs = [12, 7, 23, 5, 31, 9, 4, 18];
    const lines: number[] = [];
    for (let i = 0, r = 0; lines.length < count; r++) {
      const length = runs[r % runs.length] ?? 5;
      for (let k = 0; k < length && lines.length < count; k++) lines.push(i % used.length);
      i++;
    }
    const model = this.#model(repo, path);
    // The lines of the change are not committed yet.
    if (model && path.endsWith('session.rs') && !this.#big)
      for (const n of [88, 89, 90, 94]) lines[n] = used.length;
    return {
      commits: [
        ...used.map((c) => ({
          id: c.id,
          author: c.author,
          time: c.at,
          summary: c.subject,
          uncommitted: false,
        })),
        {
          id: '0'.repeat(40),
          author: { name: 'Not Committed Yet', email: '' },
          time: Date.now(),
          summary: '',
          uncommitted: true,
        },
      ],
      lines,
      truncated: false,
    };
  }

  /**
   * A file's history from `start`, as git simplifies it. `commits` come each before its parents. The
   * file came with the third oldest; since then every other commit changed it, and every thirteenth. A
   * merge that has one parent's version of the file (the other sides did not change it) is passed over
   * and only that parent is followed: a branch that never touched the file is not in its history, nor
   * is what came before it. A merge that differs from each parent is there. A commit's parents are the
   * nearest of the history, as git rewrites them.
   */
  history(
    path: string,
    commits: readonly {
      id: string;
      parents: readonly string[];
      author: { name: string; email: string };
      at: number;
      subject: string;
    }[],
    start: string | null,
    skip: number,
  ): HistoryPage {
    const index = new Map(commits.map((c, i) => [c.id, i]));
    const parentsOf = (i: number) =>
      (commits[i]?.parents ?? []).map((p) => index.get(p)).filter((p) => p !== undefined);
    const made = Math.max(0, commits.length - 3);
    const changed = (i: number) =>
      (commits[i]?.parents.length ?? 0) < 2 &&
      i <= made &&
      (i < 3 || i % 2 === 0 || i % 13 === 0 || i === made);
    // The commits `b` has and `a` has not, painted down the list as git finds a merge base.
    const only = (a: number, b: number): number[] => {
      const flags = new Map<number, number>([[a, 1]]);
      flags.set(b, (flags.get(b) ?? 0) | 2);
      let left = flags.get(b) === 2 ? 1 : 0;
      const out: number[] = [];
      for (let i = Math.min(a, b); left > 0 && i < commits.length; i++) {
        const f = flags.get(i);
        if (f === undefined) continue;
        if (f === 2) {
          out.push(i);
          left--;
        }
        for (const p of parentsOf(i)) {
          const was = flags.get(p) ?? 0;
          const now = was | f;
          if (now === was) continue;
          if (was === 2) left--;
          if (now === 2) left++;
          flags.set(p, now);
        }
      }
      return out;
    };
    // Each commit's parents that git follows, and whether it is in the history.
    const walk = commits.map((_, i) => {
      const parents = parentsOf(i);
      if (parents.length < 2) return { own: changed(i), parents };
      const same = parents.find((p) => parents.every((q) => q === p || !only(p, q).some(changed)));
      return same === undefined ? { own: true, parents } : { own: false, parents: [same] };
    });
    // The nearest commits of the history at or under each, oldest first so that its parents' are known.
    const nearest: number[][] = [];
    for (let i = commits.length - 1; i >= 0; i--) {
      const step = walk[i];
      nearest[i] = step?.own ? [i] : [...new Set(step?.parents.flatMap((p) => nearest[p] ?? []))];
    }
    const reached = new Set<number>();
    const queue = [index.get(start ?? '') ?? 0];
    for (let i = queue.pop(); i !== undefined; i = queue.pop()) {
      if (reached.has(i) || !commits[i]) continue;
      reached.add(i);
      queue.push(...(walk[i]?.parents ?? []));
    }
    const kept = [...reached].filter((i) => walk[i]?.own).sort((a, b) => a - b);
    // The third commit gave the file its name; it had another before.
    const renamed = path.endsWith('session.rs');
    const before = path.replace('session.rs', 'console.rs');
    const rows = kept.flatMap((i, n) => {
      const c = commits[i];
      if (!c) return [];
      const parents = [...new Set(walk[i]?.parents.flatMap((p) => nearest[p] ?? []))];
      return [
        {
          id: c.id,
          parents: parents.map((p) => commits[p]?.id ?? ''),
          author: c.author,
          at: c.at,
          written: c.at,
          subject: c.subject,
          path: n >= 3 && renamed ? before : path,
          from: n === 2 && renamed ? before : null,
          letter: n === kept.length - 1 ? 'A' : n === 2 && renamed ? 'R' : 'M',
        },
      ];
    });
    return { rows: rows.slice(skip, skip + 200), more: rows.length > skip + 200 };
  }

  /**
   * A file in conflict, with the sides' names of the operation. One that was deleted on their side holds
   * our version in the work tree, without markers, as git leaves it; a picture holds no text.
   */
  conflict(path: string, current: string, incoming: string): ConflictView {
    const parts = CONFLICTS[path.split('/').at(-1) ?? ''] ?? null;
    const deleted = path.endsWith('.md') && parts === null;
    const picture = IMAGE_NAME.test(path);
    const kept = deleted ? (REFERENCE_TREES.atlas?.[path] ?? `# ${path.split('/').at(-1) ?? path}\n`) : null;
    const merge = parts ? mergeOf(parts) : null;
    // What stands for the work file's text, for its version.
    const text = picture ? null : (merge?.current ?? kept);
    const writes = this.#writes.get(path) ?? 0;
    return {
      path,
      kind: deleted ? 'deletedByThem' : 'bothChanged',
      current: { label: current, exists: true, binary: picture, size: 120 },
      incoming: { label: incoming, exists: !deleted, binary: picture, size: 140 },
      base: null,
      merge,
      tooLarge: false,
      version:
        text === null
          ? null
          : { size: text.length, mtimeMs: writes, tag: `${text.length}:${writes}`, sha256: null },
      encoding: text === null ? null : { encoding: 'utf-8', bom: false },
      markers: merge !== null,
    };
  }

  /** The work file of a conflict has its markers: none has been written over them. */
  marked(path: string): boolean {
    return CONFLICTS[path.split('/').at(-1) ?? ''] !== undefined && !this.#resolved.has(path);
  }

  /** The text a conflict was resolved with. */
  resolved(path: string, text: string): void {
    this.#resolved.set(path, text);
    this.#wrote(path);
  }

  /** Start over: the markers are written into the file again (`checkout --merge`). */
  restart(path: string): void {
    this.#resolved.delete(path);
    this.#wrote(path);
  }

  #wrote(path: string): void {
    this.#writes.set(path, (this.#writes.get(path) ?? 0) + 1);
  }
}
