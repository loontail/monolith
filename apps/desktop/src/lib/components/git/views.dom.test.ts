// The views of one file (docs/design/redesign/git.md 2.4, 2.7, 2.10): a diff's rows, folds, picked lines
// and their keys, its windowing; Blame's runs; a conflict's cards, what they take, and Mark resolved.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { all, $, cleanup, click, press, settle, show } from '$lib/components/ui/dom';
import { git } from '$lib/git';
import {
  gitBindings,
  useGitApi,
  type DiffLine,
  type FileDiff,
  type GitApi,
  type GitOp,
  type OpResult,
} from '$lib/git/api';
import { runKeeper, useConflictKeeper } from '$lib/git/conflict/kept';
import { conflictView, fakeGitApi, fileDiff, ok, OID, REPO_ID, repoDetail, repoList } from '$lib/git/fake';
import BlameOf from './BlameView.svelte';
import ConflictOf from './ConflictView.svelte';
import DiffOf from './DiffView.svelte';

/** The views as the page mounts them: by their props. */
type View = Component<Record<string, unknown>>;
const DiffView = DiffOf as unknown as View;
const BlameView = BlameOf as unknown as View;
const ConflictView = ConflictOf as unknown as View;

const line = (kind: DiffLine['kind'], old: number | null, now: number | null, text = ''): DiffLine => ({
  kind,
  old,
  new: now,
  text,
  noNewline: false,
});

/** The drawn change of session.rs: eleven rows, two runs. */
const DRAWN: DiffLine[] = [
  line('context', 88, 88, 'pub fn resize(&self, cols: u16, rows: u16) {'),
  line('del', 89, null, '    self.pty.resize(cols, rows);'),
  line('add', null, 89, '    let (cols, rows) = size_for(cols, rows);'),
  line('add', null, 90, '    self.last_size.store(pack(cols, rows));'),
  line('add', null, 91, '    self.pty.resize(cols, rows);'),
  line('context', 90, 92, '}'),
  line('context', 91, 93, ''),
  line('context', 92, 94, 'pub fn replay(&self) -> Replay {'),
  line('del', 93, null, '    Replay::new(&self.ring)'),
  line('add', null, 95, '    Replay::sized(&self.ring, self.last_size.load())'),
  line('context', 94, 96, '}'),
];
const drawn = (over: Partial<FileDiff> = {}) =>
  fileDiff({
    path: 'session.rs',
    what: 'text',
    rev: 'r1',
    hunks: [{ oldStart: 88, newStart: 88, section: '', lines: DRAWN }],
    ...over,
  });

/** A whole file of `n` lines with one line changed every `every`. */
function whole(n: number, every: number): FileDiff {
  const lines: DiffLine[] = [];
  let [old, now] = [1, 1];
  for (let i = 0; i < n; i++) {
    if (i % every === every - 1) {
      lines.push(line('del', old++, null, `old ${i}`), line('add', null, now++, `new ${i}`));
    } else lines.push(line('context', old++, now++, `line ${i}`));
  }
  return fileDiff({
    path: 'big.rs',
    what: 'text',
    rev: `w${n}`,
    hunks: [{ oldStart: 1, newStart: 1, section: '', lines }],
  });
}

let ops: GitOp[] = [];
let project = 0;

async function withApi(over: Partial<GitApi>): Promise<void> {
  ops = [];
  useGitApi(
    fakeGitApi({
      gitRepos: () => ok(repoList()),
      gitRepo: () => ok(repoDetail()),
      gitOp: (_repo, op) => {
        ops.push(op);
        return ok<OpResult>({ kind: 'done', detail: repoDetail(), refsMoved: false, note: null });
      },
      ...over,
    }),
  );
  // A project of its own lists the repository: the app's Git state is one for all cases.
  await git.ensure(`views-${++project}`);
}

beforeEach(() => {
  ops = [];
  // What a conflict view kept in one case is not another's.
  useConflictKeeper(runKeeper());
});
afterEach(async () => {
  await cleanup();
  useGitApi(gitBindings);
});

const SOURCE = { kind: 'unstaged' as const, path: 'session.rs', from: null };

describe('a diff (2.4, 2.7)', () => {
  it('shows the drawn rows, the current run marked, the strip for the work tree', async () => {
    await withApi({ gitDiff: () => ok(drawn()) });
    show(DiffView, { repoId: REPO_ID, source: SOURCE, tools: 'strip' });
    await settle();
    expect(all('[data-diff]')).toHaveLength(11);
    expect(all('[data-diff="add"]')).toHaveLength(4);
    expect(all('[data-git-lines]').map((b) => b.dataset.gitLines)).toEqual(['discard', 'stage']);
    // The first run is current: its four rows have the bar.
    expect(all('[data-diff][aria-current="true"]')).toHaveLength(4);
  });

  it('stages the picked lines by their numbers, else the current run', async () => {
    await withApi({ gitDiff: () => ok(drawn()) });
    show(DiffView, { repoId: REPO_ID, source: SOURCE, tools: 'strip' });
    await settle();
    await click($('[data-diff="del"] [data-diff-number="old"]'));
    await click(all('[data-diff="add"] [data-diff-number="new"]')[1] as HTMLElement, { shiftKey: true });
    expect(all('[role="option"][aria-selected="true"]')).toHaveLength(3);
    await click($('[data-git-lines="stage"]'));
    expect(ops).toEqual([
      { op: 'stageLines', source: SOURCE, rev: 'r1', picks: { old: [89], new: [89, 90] } },
    ]);
    await click($('[data-git-lines="discard"]'));
    expect(ops[1]).toMatchObject({ op: 'discardLines', picks: { old: [89], new: [89, 90, 91] } });
  });

  it('moves between runs and picks with the keys; Esc clears, then leaves it to the view', async () => {
    await withApi({ gitDiff: () => ok(drawn()) });
    show(DiffView, { repoId: REPO_ID, source: SOURCE, tools: 'strip' });
    await settle();
    $('[role="listbox"]').focus();
    await press('j');
    expect(all('[data-diff][aria-current="true"]')).toHaveLength(2);
    await press('ArrowDown');
    await press(' ');
    expect(all('[role="option"][aria-selected="true"]')).toHaveLength(1);
    const first = await press('Escape');
    expect(first.defaultPrevented).toBe(true);
    expect(all('[role="option"][aria-selected="true"]')).toHaveLength(0);
    const second = await press('Escape');
    expect(second.defaultPrevented).toBe(false);
    await press('Enter');
    expect(ops[0]).toMatchObject({ op: 'stageLines', picks: { old: [93], new: [95] } });
  });

  it('folds long unchanged runs and opens them', async () => {
    await withApi({ gitDiff: () => ok(whole(60, 30)) });
    show(DiffView, { repoId: REPO_ID, source: SOURCE, tools: 'none' });
    await settle();
    const folds = all('[data-git-fold]');
    expect(folds.map((f) => f.dataset.gitFold)).toEqual(['26', '23']);
    const rows = () => Number($('[data-git-diff-rows]').dataset.gitDiffRows);
    const before = rows();
    await click(folds[0] as HTMLElement);
    expect($('[data-git-fold="26"]').getAttribute('aria-expanded')).toBe('true');
    expect(rows()).toBe(before + 26);
  });

  it('puts at most some hundred rows of 20 000 into the page', async () => {
    await withApi({ gitDiff: () => ok(whole(20_000, 7)) });
    show(DiffView, { repoId: REPO_ID, source: SOURCE, tools: 'strip' });
    await settle();
    expect(Number($('[data-git-diff-rows]').dataset.gitDiffRows)).toBeGreaterThan(20_000);
    expect(all('[role="option"]').length).toBeLessThanOrEqual(120);
  });

  it('shows the two sides beside each other, blanks where one is shorter', async () => {
    await withApi({ gitDiff: () => ok(drawn()) });
    show(DiffView, { repoId: REPO_ID, source: SOURCE, layout: 'split', tools: 'none' });
    await settle();
    expect(all('[role="option"]')).toHaveLength(9);
    expect(all('[data-diff-number="old"]')).toHaveLength(7);
    expect(all('[data-diff-number="new"]')).toHaveLength(9);
  });

  it('says what a diff is that has no lines', async () => {
    const said = async (diff: FileDiff) => {
      await withApi({ gitDiff: () => ok(diff) });
      show(DiffView, { repoId: REPO_ID, source: SOURCE });
      await settle();
      const text = document.body.textContent ?? '';
      await cleanup();
      return text;
    };
    expect(await said(fileDiff({ what: 'binary' }))).toContain('This file is not text.');
    expect(await said(fileDiff({ what: 'protected' }))).toContain('This file is never shown here');
    expect(await said(fileDiff({ what: 'empty' }))).toContain('No changes');
    expect(await said(fileDiff({ what: 'empty', from: 'old.rs' }))).toContain('Renamed from old.rs');
  });
});

describe('Blame (2.7)', () => {
  it('says who wrote a run once, and nothing on uncommitted lines', async () => {
    const commit = (id: string, name: string) => ({
      id: id.repeat(40),
      author: { name, email: `${name}@example.invalid` },
      time: Date.now() - 3 * 86_400_000,
      summary: `By ${name}`,
      uncommitted: false,
    });
    // Made before the view reads the clock: their age is 3 days and some milliseconds, never under.
    const commits = [commit('a', 'Sam Reed'), commit('b', 'Kim'), { ...commit('0', ''), uncommitted: true }];
    await withApi({
      gitBlob: () => ok(new TextEncoder().encode('a\nb\nc\nd\n').buffer as ArrayBuffer),
      gitBlame: () => ok({ commits, lines: [0, 0, 1, 2], truncated: false }),
    });
    show(BlameView, { repoId: REPO_ID, path: 'a.rs', rev: OID });
    await settle();
    expect(all('[data-git-blame-who]').map((b) => b.textContent?.trim())).toEqual(['Sam 3 d', 'Kim 3 d']);
    expect($('[data-git-blame-lines]').dataset.gitBlameLines).toBe('4');
  });

  it('draws only the lines on screen of a file of 5 000, and goes to its end with the keys', async () => {
    const n = 5_000;
    const text = Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');
    const commits = ['a', 'b', 'c'].map((id, i) => ({
      id: id.repeat(40),
      author: { name: `Author${i}`, email: `a${i}@example.invalid` },
      time: Date.now() - (i + 1) * 86_400_000,
      summary: `Commit ${id}`,
      uncommitted: false,
    }));
    await withApi({
      gitBlob: () => ok(new TextEncoder().encode(text).buffer as ArrayBuffer),
      // Runs of 7 lines by turns.
      gitBlame: () =>
        ok({ commits, lines: Array.from({ length: n }, (_, i) => Math.floor(i / 7) % 3), truncated: false }),
    });
    show(BlameView, { repoId: REPO_ID, path: 'big.rs', rev: OID });
    await settle();
    expect($('[data-git-blame-lines]').dataset.gitBlameLines).toBe(String(n));
    expect(all('[data-line]').length).toBeLessThanOrEqual(120);
    $('[data-git-blame-lines]').focus();
    await press('End');
    await settle();
    expect(document.activeElement?.getAttribute('data-line')).toBe(String(n));
    expect(document.activeElement?.textContent).toContain(`line ${n}`);
  });

  it('says that a file is not committed yet', async () => {
    await withApi({
      gitBlame: () =>
        Promise.resolve({ status: 'error', error: { kind: 'refused', code: 'notTracked', message: 'x' } }),
    });
    show(BlameView, { repoId: REPO_ID, path: 'a.rs', rev: OID });
    await settle();
    expect(document.body.textContent).toContain('This file is not committed yet.');
  });
});

describe('a conflict (2.10)', () => {
  const TEXT = [
    'top',
    '<<<<<<< HEAD',
    'mine',
    '=======',
    'theirs',
    '>>>>>>> side',
    'middle',
    '<<<<<<< HEAD',
    'one',
    '=======',
    'two',
    '>>>>>>> side',
    'end',
    '',
  ].join('\n');
  const version = { size: TEXT.length, mtimeMs: 1, tag: 't', sha256: null };

  it('shows each block as a card, takes sides, and resolves with the text and its version', async () => {
    await withApi({
      gitConflict: () => ok(conflictView({ path: 'a.rs', text: TEXT, version, markers: true })),
    });
    show(ConflictView, { repoId: REPO_ID, path: 'a.rs' });
    await settle();
    expect(all('[data-git-conflict-block]')).toHaveLength(2);
    const resolve = $('[data-git-resolve]');
    expect(resolve.getAttribute('aria-disabled') ?? resolve.getAttribute('disabled')).not.toBeNull();
    const take = (block: number, name: string) =>
      all(`[data-git-conflict-block="${block}"] button`).find((b) => b.textContent?.trim() === name);
    await click(take(0, 'Take') as HTMLElement);
    expect(all('[data-git-conflict-block]')).toHaveLength(1);
    await click(take(0, 'Take both') as HTMLElement);
    expect(all('[data-git-conflict-block]')).toHaveLength(0);
    await click($('[data-git-resolve]'));
    expect(ops).toEqual([
      {
        op: 'resolve',
        path: 'a.rs',
        how: { kind: 'text', text: 'top\nmine\nmiddle\none\ntwo\nend\n', version },
      },
    ]);
  });

  it('writes the resolved text in the line breaks of the file', async () => {
    const crlf = TEXT.replaceAll('\n', '\r\n');
    await withApi({
      gitConflict: () => ok(conflictView({ path: 'a.rs', text: crlf, version, markers: true })),
    });
    show(ConflictView, { repoId: REPO_ID, path: 'a.rs' });
    await settle();
    const take = (name: string) =>
      all('[data-git-conflict-block="0"] button').filter((b) => b.textContent?.trim() === name);
    await click(take('Take')[1] as HTMLElement);
    await click(take('Take both')[0] as HTMLElement);
    await click($('[data-git-resolve]'));
    expect(ops).toEqual([
      {
        op: 'resolve',
        path: 'a.rs',
        how: { kind: 'text', text: 'top\r\ntheirs\r\nmiddle\r\none\r\ntwo\r\nend\r\n', version },
      },
    ]);
  });

  it('keeps what was typed while the file is the same, and nothing of it once resolved', async () => {
    let now = version;
    await withApi({
      gitConflict: () => ok(conflictView({ path: 'a.rs', text: TEXT, version: now, markers: true })),
    });
    const take = (name: string) =>
      all('[data-git-conflict-block="0"] button').find((b) => b.textContent?.trim() === name) as HTMLElement;
    const again = async () => {
      await cleanup();
      show(ConflictView, { repoId: REPO_ID, path: 'a.rs' });
      await settle();
      return all('[data-git-conflict-block]').length;
    };
    show(ConflictView, { repoId: REPO_ID, path: 'a.rs' });
    await settle();
    await click(take('Take'));
    expect(await again(), 'one block is left, as it was typed').toBe(1);
    // The file changed on disk meanwhile: it shows as it is now.
    now = { ...version, mtimeMs: 2 };
    expect(await again()).toBe(2);
    await click(take('Take'));
    await click(take('Take both'));
    await click($('[data-git-resolve]'));
    expect(ops.map((op) => op.op)).toEqual(['resolve']);
    expect(await again(), 'resolved: nothing typed comes back').toBe(2);
  });

  it('offers the two ways out of a file without markers', async () => {
    await withApi({
      gitConflict: () => ok(conflictView({ path: 'docs/a.md', kind: 'deletedByThem', text: null })),
    });
    show(ConflictView, { repoId: REPO_ID, path: 'docs/a.md' });
    await settle();
    expect(document.body.textContent).toContain('a.md was deleted on one side');
    const keep = all('button').find((b) => b.textContent?.trim() === 'Keep');
    await click(keep as HTMLElement);
    expect(ops).toEqual([{ op: 'resolve', path: 'docs/a.md', how: { kind: 'keep' } }]);
  });
});
