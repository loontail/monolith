// The views of one file: a diff's rows, folds, picked lines
// and their keys, its windowing; a conflict's cards, what they take, and Mark resolved; a file in place of
// the graph, its pills and its history.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { all, $, cleanup, click, press, settle, show } from '$lib/components/ui/dom';
import { git } from '$lib/git';
import {
  gitBindings,
  useGitApi,
  type DiffLine,
  type DiffSource,
  type FileDiff,
  type GitApi,
  type GitOp,
  type OpResult,
} from '$lib/git/api';
import { runKeeper, useConflictKeeper } from '$lib/git/conflict/kept';
import {
  change,
  conflictView,
  fakeGitApi,
  fileDiff,
  ok,
  refused,
  REPO_ID,
  repoDetail,
  repoList,
  repoView,
} from '$lib/git/fake';
import type { RootInfo } from '$lib/ipc/bindings';
import { app, layout } from '$lib/stores';
import { project as testProject } from '$lib/testing';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import CentreOf from './CentreFile.svelte';
import HarnessOf from './CentreHarness.svelte';
import ConflictOf from './ConflictView.svelte';
import DiffOf from './DiffView.svelte';
import ImageOf from './ImageDiff.svelte';

/** The views as the page mounts them: by their props. */
type View = Component<Record<string, unknown>>;
const DiffView = DiffOf as unknown as View;
const ConflictView = ConflictOf as unknown as View;
const ImageView = ImageOf as unknown as View;
const CentreFile = CentreOf as unknown as View;
const CentreHarness = HarnessOf as unknown as View;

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
    // The option is the control: nothing that takes a press stands inside it.
    expect(all('[role="option"] button, [role="option"] [role="button"]')).toEqual([]);
    await click(folds[0] as HTMLElement);
    expect($('[data-git-fold="26"]').textContent?.trim()).toBe('Hide unchanged lines');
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

  /** Opens the lines' menu on an element; the names of its items. */
  async function menuOn(target: HTMLElement, at = { clientX: 5, clientY: 5 }): Promise<string[]> {
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, ...at }));
    await settle();
    return all('[role="menuitem"]').map((item) => item.textContent?.replace(/\s+/gu, ' ').trim() ?? '');
  }

  it('offers only Copy on an unchanged line while none is picked, and copies that line', async () => {
    await withApi({ gitDiff: () => ok(drawn()) });
    show(DiffView, { repoId: REPO_ID, source: SOURCE, tools: 'bar' });
    await settle();
    const replay = all('[data-diff="context"]').find((r) => r.textContent?.includes('pub fn replay'));
    const items = await menuOn(replay as HTMLElement);
    expect(items).toHaveLength(1);
    expect(items[0]).toContain('Copy');
    // Nothing was picked, so nothing would have been staged or discarded.
    expect(all('[role="option"][aria-selected="true"]')).toHaveLength(0);
  });

  it('opens the menu from the keys on the line of the cursor', async () => {
    await withApi({ gitDiff: () => ok(drawn()) });
    show(DiffView, { repoId: REPO_ID, source: SOURCE, tools: 'strip' });
    await settle();
    const list = $('[role="listbox"]');
    list.focus();
    await press('ArrowDown');
    await press(' ');
    // Shift+F10 and the menu key: the list's own event, without a place of the pointer.
    const items = await menuOn(list, { clientX: 0, clientY: 0 });
    expect(items.map((i) => i.replace(/ Ctrl C| Del/u, ''))).toEqual([
      'Stage these lines',
      'Copy',
      'Discard',
    ]);
  });

  it('picks the line of the half that was clicked in Split', async () => {
    await withApi({ gitDiff: () => ok(drawn()) });
    show(DiffView, { repoId: REPO_ID, source: SOURCE, layout: 'split', tools: 'strip' });
    await settle();
    const added = all('[data-diff-half="new"] [data-diff="add"]').find((r) =>
      r.textContent?.includes('size_for'),
    );
    const text = added?.querySelector('.select-text') as HTMLElement;
    await menuOn(text);
    await click(all('[role="menuitem"]').find((i) => i.textContent?.includes('Stage')) as HTMLElement);
    expect(ops).toEqual([{ op: 'stageLines', source: SOURCE, rev: 'r1', picks: { old: [], new: [89] } }]);
  });

  it('says in the file tab why a line action failed', async () => {
    await withApi({
      gitDiff: () => ok(drawn()),
      gitOp: (_repo, op) => {
        ops.push(op);
        return ok<OpResult>({
          kind: 'failed',
          failure: { code: 'filtered', subject: null, files: [], line: '', output: false, op: 1 },
          detail: null,
        });
      },
    });
    show(DiffView, { repoId: REPO_ID, source: SOURCE, tools: 'bar' });
    await settle();
    await click($('[data-diff="add"] [data-diff-number="new"]'));
    await click($('[data-git-linebar-float] [data-git-lines="discard"]'));
    expect($('[data-git-lines-failed]').getAttribute('role')).toBe('alert');
    expect($('[data-git-lines-failed]').textContent).toContain('discard the whole file instead');
    await click($('[data-git-lines-failed] button'));
    expect(all('[data-git-lines-failed]')).toHaveLength(0);
  });

  it('shows a new file that was staged since by what is left of it', async () => {
    const asked: DiffSource[] = [];
    await withApi({
      gitDiff: (_repo, source) => {
        asked.push(source);
        return ok(drawn());
      },
      gitRepo: () => ok(repoDetail({ files: [change('session.rs', { untracked: true, letter: 'A' })] })),
    });
    const untracked = { kind: 'untracked' as const, path: 'session.rs' };
    git.repo(REPO_ID)?.take(repoDetail({ files: [change('session.rs', { untracked: true, letter: 'A' })] }));
    show(DiffView, { repoId: REPO_ID, source: untracked, tools: 'strip' });
    await settle();
    expect(asked.at(-1)).toEqual(untracked);
    git.repo(REPO_ID)?.take(repoDetail({ files: [change('session.rs', { group: 'staged', letter: 'A' })] }));
    await settle();
    expect(asked.at(-1)).toEqual({ kind: 'unstaged', path: 'session.rs', from: null });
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

  it('offers the two ways out of a file deleted on one side, whose other version is in the work tree', async () => {
    const left = { label: 'side', exists: false, binary: false, size: 0 };
    await withApi({
      gitConflict: () =>
        ok(
          conflictView({
            path: 'docs/a.md',
            kind: 'deletedByThem',
            incoming: left,
            text: '# a\n',
            version,
            markers: false,
          }),
        ),
    });
    show(ConflictView, { repoId: REPO_ID, path: 'docs/a.md' });
    await settle();
    expect(document.body.textContent).toContain('a.md was deleted on one side');
    expect(all('[data-git-resolve]')).toHaveLength(0);
    expect($('[data-code-editor]').classList.contains('hidden')).toBe(true);
    const way = (name: string) => all('button').find((b) => b.textContent?.trim() === name) as HTMLElement;
    expect(way('Delete')).toBeTruthy();
    await click(way('Keep'));
    expect(ops).toEqual([{ op: 'resolve', path: 'docs/a.md', how: { kind: 'keep' } }]);
  });

  it('follows the checkout: Start over shows the markers again, a conflict resolved elsewhere leaves', async () => {
    const resolvedText = 'top\nmine\nmiddle\none\nend\n';
    let text = resolvedText;
    let gone = false;
    let left = 0;
    await withApi({
      gitConflict: () =>
        gone
          ? refused('gone')
          : ok(conflictView({ path: 'a.rs', text, version: { ...version, tag: text }, markers: true })),
    });
    show(ConflictView, { repoId: REPO_ID, path: 'a.rs', onresolved: () => left++ });
    await settle();
    expect(all('[data-git-conflict-block]')).toHaveLength(0);
    // The row's Start over wrote the markers back: the next read of the checkout shows them.
    text = TEXT;
    git.repo(REPO_ID)?.take(repoDetail());
    await settle();
    expect(all('[data-git-conflict-block]')).toHaveLength(2);
    // The same file read again keeps what the editor holds.
    await click(
      all('[data-git-conflict-block="0"] button').find(
        (b) => b.textContent?.trim() === 'Take',
      ) as HTMLElement,
    );
    git.repo(REPO_ID)?.take(repoDetail());
    await settle();
    expect(all('[data-git-conflict-block]')).toHaveLength(1);
    // Taken from the row's menu: it is in no conflict any more.
    gone = true;
    git.repo(REPO_ID)?.take(repoDetail());
    await settle();
    expect(left).toBe(1);
  });
});

describe('a picture (2.7)', () => {
  it('says why a side could not be read, and reads it again', async () => {
    let fail = true;
    let reads = 0;
    await withApi({
      gitBlob: () => {
        reads++;
        return fail
          ? refused('failed', 'disk read failed')
          : ok(new Uint8Array([1, 2, 3]).buffer as ArrayBuffer);
      },
    });
    const diff = fileDiff({ path: 'logo.png', what: 'binary', image: true, oldSize: 112, newSize: 132 });
    show(ImageView, {
      repoId: REPO_ID,
      source: { kind: 'staged', path: 'logo.png', from: null },
      diff,
      target: null,
    });
    await settle();
    expect(document.body.textContent).toContain('disk read failed');
    expect(document.body.textContent).not.toContain('too large');
    fail = false;
    await click(all('button').find((b) => b.textContent?.trim() === 'Try again') as HTMLElement);
    await settle();
    expect(reads).toBe(4);
    expect(all('[data-git-image-side] img')).toHaveLength(2);
  });

  it('says that pictures are too large only when they are', async () => {
    await withApi({});
    const big = 17 * 1024 * 1024;
    const diff = fileDiff({ path: 'logo.png', what: 'binary', image: true, oldSize: big, newSize: big });
    show(ImageView, {
      repoId: REPO_ID,
      source: { kind: 'staged', path: 'logo.png', from: null },
      diff,
      target: null,
    });
    await settle();
    expect(document.body.textContent).toContain('These pictures are too large to show.');
  });
});

describe('a file in the centre (2.7)', () => {
  const rowsOf = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: (from + i).toString(16).padStart(40, '0'),
      parents: [(from + i + 1).toString(16).padStart(40, '0')],
      author: { name: 'Sam', email: 'sam@example.invalid' },
      at: Date.now(),
      subject: `Commit ${from + i}`,
      path: 'session.rs',
      from: null,
      letter: 'M',
    }));

  it('shows here the history of a file without a tab, says when a later page failed, opens a commit in the graph', async () => {
    let reads = 0;
    await withApi({
      gitDiff: () => ok(drawn()),
      gitFileHistory: (_repo, _path, _rev, skip) => {
        reads++;
        if (skip > 0) return refused('failed', 'history broke');
        return ok({ rows: rowsOf(0, 200), more: true });
      },
    });
    const projectId = `views-${project}`;
    const repo = git.repo(REPO_ID);
    if (!repo) throw new Error('no repository');
    // No project has the folder: the file has no tab of its own.
    repo.open({ kind: 'unstaged', path: 'session.rs', from: null }, 'history');
    show(CentreHarness, { projectId });
    await settle();
    expect(all('[data-git-history-row]')).toHaveLength(200);
    // The names of branches and tags are the graph's.
    expect(all('[data-column]').map((c) => c.dataset.column)).toEqual(['graph', 'message', 'when']);
    await click(all('button').find((b) => b.textContent?.trim() === 'Show more') as HTMLElement);
    await settle();
    // The rows stay, and the failure says so under them.
    expect(all('[data-git-history-row]')).toHaveLength(200);
    expect(document.body.textContent).toContain('history broke');
    expect(reads).toBe(2);
    // History again: the diff; and again, the history.
    await click($('[data-git-centre="history"]'));
    await settle();
    expect(repo.centre?.mode).toBe('diff');
    await click($('[data-git-centre="history"]'));
    await settle();
    expect(repo.centre?.mode).toBe('history');
    // A commit: the graph again, at that commit, selected (its details show beside it).
    const picked = rowsOf(150, 1)[0]?.id;
    await click(all('[data-git-history-row]')[150] as HTMLElement);
    await settle();
    expect(repo.centre).toBeNull();
    expect(all('[data-git-file]')).toHaveLength(0);
    expect(repo.selection).toEqual({ kind: 'commit', id: picked });
    expect(repo.reveal).toEqual({ id: picked });
    expect(layout.active.kind).toBe('git');
    layout.forceClose(layout.tabs.map((t) => t.id));
  });

  it('leaves out what does not apply: the layout and Blame of a picture, the pills of a submodule', async () => {
    const said = async (diff: FileDiff) => {
      await withApi({ gitDiff: () => ok(diff) });
      app.projects = [testProject(`views-${project}`, 'atlas', { path: 'C:\\src\\atlas' })];
      const repo = git.repo(REPO_ID);
      if (!repo) throw new Error('no repository');
      repo.open({ kind: 'unstaged', path: diff.path, from: null });
      show(CentreFile, { projectId: `views-${project}`, repo, centre: repo.centre, onclose: () => {} });
      await settle();
      const out = {
        layout: all('[role="radio"]').length,
        pills: all('[data-git-centre]').map((b) => b.dataset.gitCentre),
      };
      await cleanup();
      app.projects = [];
      return out;
    };
    expect(await said(drawn())).toEqual({ layout: 2, pills: ['edit', 'blame', 'history'] });
    expect(await said(fileDiff({ path: 'logo.png', what: 'binary', image: true, newSize: 3 }))).toEqual({
      layout: 0,
      pills: ['preview', 'history'],
    });
    const submodule = { from: 'a'.repeat(40), to: 'b'.repeat(40), dirty: false };
    expect(await said(fileDiff({ path: 'proto', what: 'submodule', submodule }))).toEqual({
      layout: 0,
      pills: [],
    });
  });

  it('knows what a diff is when it opens again from what was read before', async () => {
    const submodule = { from: 'a'.repeat(40), to: 'b'.repeat(40), dirty: false };
    await withApi({ gitDiff: () => ok(fileDiff({ path: 'proto', what: 'submodule', submodule })) });
    const repo = git.repo(REPO_ID);
    if (!repo) throw new Error('no repository');
    repo.open({ kind: 'unstaged', path: 'proto', from: null });
    show(CentreFile, {
      projectId: `views-${project}`,
      repo,
      get centre() {
        return repo.centre;
      },
      onclose: () => {},
    });
    await settle();
    expect(all('[data-git-centre="blame"]')).toHaveLength(0);
    // The row is clicked again: a source of its own, the same diff.
    repo.open({ kind: 'unstaged', path: 'proto', from: null });
    await settle();
    expect(all('[data-git-centre="blame"]'), 'the second view of the same diff').toHaveLength(0);
  });

  it('opens the repository of a submodule, which closes the view that offered it', async () => {
    const submodule = { from: 'a'.repeat(40), to: 'b'.repeat(40), dirty: false };
    // A repository of its own: the others of this file belong to the projects before.
    const host = repoView({
      id: '1111111111111111',
      key: 'c:\\src\\host\\.git',
      name: 'host',
      path: 'C:\\src\\host',
    });
    const proto = repoView({
      id: '2222222222222222',
      key: 'c:\\src\\host\\proto\\.git',
      name: 'proto',
      rel: 'proto',
      path: 'C:\\src\\host\\proto',
      kind: 'submodule',
      parent: host.id,
    });
    await withApi({
      gitRepos: () => ok(repoList({ repos: [host, proto] })),
      gitDiff: () => ok(fileDiff({ path: 'proto', what: 'submodule', submodule })),
    });
    const projectId = `views-${project}`;
    const repo = git.repo(host.id);
    if (!repo) throw new Error('no repository');
    repo.open({ kind: 'unstaged', path: 'proto', from: null });
    show(CentreHarness, { projectId });
    await settle();
    const thrown: unknown[] = [];
    const heard = (event: ErrorEvent) => thrown.push(event.error);
    window.addEventListener('error', heard);
    try {
      const open = all('button').find((b) => b.textContent?.trim() === 'Open repository');
      if (!open) throw new Error('no Open repository');
      await click(open);
      await settle();
    } finally {
      window.removeEventListener('error', heard);
    }
    expect(thrown).toEqual([]);
    expect(git.project(projectId).picked).toBe(proto.key);
    expect(git.view(projectId, 'tab')?.id).toBe(proto.id);
    expect(all('[data-git-submodule]'), 'the parent’s view closed').toHaveLength(0);
  });

  it('offers no tab of a commit’s file that is not in the work tree, and the tabs of one that is', async () => {
    const root = {
      id: 'r1',
      kind: 'project',
      name: 'atlas',
      path: 'C:\\src\\atlas',
      readOnly: false,
    } as RootInfo;
    const pills = async (there: boolean) => {
      useWorkspace({
        ...workspaceBindings,
        wsRoots: async () => ({ status: 'ok', data: [root] }),
        fsStat: async (_root, paths) => ({
          status: 'ok',
          data: paths.map(() =>
            there
              ? { stat: { isDir: false, size: 1, version: null }, error: null }
              : { stat: null, error: 'notFound' as const },
          ),
        }),
      } as WorkspaceApi);
      await withApi({ gitDiff: () => ok(drawn()) });
      app.projects = [testProject(`views-${project}`, 'atlas', { path: root.path })];
      const repo = git.repo(REPO_ID);
      if (!repo) throw new Error('no repository');
      repo.open({ kind: 'commit', id: 'c'.repeat(40), path: 'session.rs', from: null });
      show(CentreFile, { projectId: `views-${project}`, repo, centre: repo.centre, onclose: () => {} });
      await settle();
      const out = all('[data-git-centre]').map((b) => b.dataset.gitCentre);
      await cleanup();
      app.projects = [];
      useWorkspace(workspaceBindings);
      return out;
    };
    expect(await pills(false)).toEqual(['history']);
    expect(await pills(true)).toEqual(['edit', 'blame', 'history']);
  });

  it('opens Edit, Blame and History in the file’s own tab, and the Git tab stays as it was', async () => {
    await withApi({
      gitDiff: () => ok(drawn()),
      gitFileHistory: () => ok({ rows: rowsOf(0, 3), more: false }),
    });
    const projectId = `views-${project}`;
    app.projects = [testProject(projectId, 'atlas', { path: 'C:\\src\\atlas' })];
    const repo = git.repo(REPO_ID);
    if (!repo) throw new Error('no repository');
    repo.open({ kind: 'unstaged', path: 'session.rs', from: null });
    show(CentreFile, {
      projectId,
      repo,
      get centre() {
        return repo.centre;
      },
      onclose: () => {},
    });
    await settle();
    await click($('[data-git-centre="blame"]'));
    expect(layout.active).toMatchObject({ kind: 'file', mode: 'blame', preview: false });
    expect(layout.active.target?.path).toBe('session.rs');
    await click($('[data-git-centre="edit"]'));
    expect(layout.active).toMatchObject({ kind: 'file', mode: 'edit' });
    // History too; the file's diff stays where it was.
    await click($('[data-git-centre="history"]'));
    await settle();
    expect(layout.active).toMatchObject({ kind: 'file', mode: 'history', preview: false });
    expect(layout.active.target?.path).toBe('session.rs');
    expect(repo.centre).toMatchObject({ mode: 'diff', source: { kind: 'unstaged', path: 'session.rs' } });
    expect(all('[data-git-history]')).toHaveLength(0);
    expect(all('[data-git-layout]')).toHaveLength(1);
    layout.forceClose(layout.tabs.map((t) => t.id));
    app.projects = [];
  });
});
