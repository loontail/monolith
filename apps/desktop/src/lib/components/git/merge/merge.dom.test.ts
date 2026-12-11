// The merge tool in a DOM: A, B and the output; ticks of whole hunks, in the order picked; what is
// typed into a hole; Take all and Ctrl+Z; Save with the text and its version; the draft over the same
// version of the file; the card of a file with no text of two sides; Reset; a conflict resolved
// elsewhere.

import { undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { all, $, cleanup, click, settle, show, trusted } from '@monolith/design-system/dom';
import { git } from '$lib/git';
import {
  gitBindings,
  useGitApi,
  type ConflictView,
  type GitOp,
  type MergeText,
  type OpResult,
} from '$lib/git/api';
import { runKeeper, useConflictKeeper } from '$lib/git/conflict/kept';
import { conflictView, fakeGitApi, ok, refused, REPO_ID, repoDetail, repoList } from '$lib/git/fake';
import ToolOf from './MergeTool.svelte';

const MergeTool = ToolOf as unknown as Component<Record<string, unknown>>;

/** a.rs: two conflicts between what merged. */
const merge = (eol = '\n'): MergeText => {
  const text = (lines: string[]) => lines.map((l) => `${l}${eol}`).join('');
  return {
    current: text(['top', 'mine', 'middle', 'one', 'end']),
    incoming: text(['top', 'theirs', 'middle', 'two', 'end']),
    pieces: [
      { kind: 'clean', text: text(['top']) },
      { kind: 'conflict', current: { from: 1, to: 2 }, incoming: { from: 1, to: 2 } },
      { kind: 'clean', text: text(['middle']) },
      { kind: 'conflict', current: { from: 3, to: 4 }, incoming: { from: 3, to: 4 } },
      { kind: 'clean', text: text(['end']) },
    ],
    rebuilt: false,
  };
};
const VERSION = { size: 40, mtimeMs: 1, tag: 't', sha256: null };
const read = (over: Partial<ConflictView> = {}) =>
  conflictView({
    path: 'a.rs',
    merge: merge(),
    version: VERSION,
    encoding: { encoding: 'utf-8', bom: false },
    markers: true,
    ...over,
  });

let ops: GitOp[] = [];
let project = 0;

async function withApi(conflict: () => ReturnType<typeof ok<ConflictView>> | ReturnType<typeof refused>) {
  ops = [];
  useGitApi(
    fakeGitApi({
      gitRepos: () => ok(repoList()),
      gitRepo: () => ok(repoDetail()),
      gitConflict: conflict,
      gitOp: (_repo, op) => {
        ops.push(op);
        return ok<OpResult>({ kind: 'done', detail: repoDetail(), refsMoved: false, note: null });
      },
    }),
  );
  await git.ensure(`merge-${++project}`);
}

async function open(more: Record<string, unknown> = {}): Promise<void> {
  show(MergeTool, { repoId: REPO_ID, path: 'a.rs', ...more });
  await settle();
}

beforeEach(() => {
  ops = [];
  // What a tool kept in one case is not another's.
  useConflictKeeper(runKeeper());
});
afterEach(async () => {
  await cleanup();
  useGitApi(gitBindings);
});

/** A hunk's box in A or B. */
const hunk = (side: 'A' | 'B', n: number) =>
  all('button').find(
    (b) => b.getAttribute('aria-label') === `Conflict ${n} of ${side} into the output`,
  ) as HTMLElement;
const output = () => EditorView.findFromDOM($('[data-merge-pane="out"] .cm-editor')) as EditorView;
const status = () => $('[data-merge-status]').textContent?.trim();
const saveOff = () => {
  const save = $('[data-merge-save]');
  return save.getAttribute('aria-disabled') === 'true' || save.hasAttribute('disabled');
};

describe('the merge tool', () => {
  it('shows A, B and the output; Save waits for each conflict; ticks fill them in the order picked', async () => {
    await withApi(() => ok(read()));
    await open();
    expect(all('[data-merge-pane]').map((p) => p.dataset.mergePane)).toEqual(['a', 'b', 'out']);
    expect(all('[data-merge-head]')).toHaveLength(4);
    expect($('[data-merge-position]').textContent?.trim()).toBe('Conflict 1 of 2');
    expect(status()).toBe('2 conflicts wait');
    expect(saveOff()).toBe(true);
    // B first, then A: B's line comes first.
    await click(hunk('B', 1));
    await click(hunk('A', 1));
    expect(output().state.doc.toString()).toBe('top\ntheirs\nmine\nmiddle\n\nend\n');
    expect(status()).toBe('1 conflict waits');
    await click(hunk('A', 2));
    expect(status()).toBe('Every conflict is resolved');
    expect(saveOff()).toBe(false);
    await click('[data-merge-save]');
    expect(ops).toEqual([
      {
        op: 'resolve',
        path: 'a.rs',
        how: { kind: 'text', text: 'top\ntheirs\nmine\nmiddle\none\nend\n', version: VERSION },
      },
    ]);
  });

  it('ticks a single line with Space and a whole hunk with Enter, on the caret’s line in A or B', async () => {
    await withApi(() => ok(read()));
    await open();
    const side = EditorView.findFromDOM($('[data-merge-pane="b"] .cm-editor')) as EditorView;
    const key = (name: string) =>
      side.contentDOM.dispatchEvent(
        new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }),
      );
    // B's second line is the first conflict's.
    side.dispatch({ selection: { anchor: side.state.doc.line(2).from } });
    key(' ');
    await settle();
    expect(output().state.doc.line(2).text).toBe('theirs');
    // Its hunk again, whole: all of it was ticked, so it goes.
    key('Enter');
    await settle();
    expect(status()).toBe('2 conflicts wait');
    // A line that is no conflict's ticks nothing.
    side.dispatch({ selection: { anchor: 0 } });
    key(' ');
    await settle();
    expect(status()).toBe('2 conflicts wait');
  });

  it('ends the file as the side picked last ends it, where a conflict is its end', async () => {
    const atEnd: MergeText = {
      current: 'top\nmine',
      incoming: 'top\ntheirs\n',
      pieces: [
        { kind: 'clean', text: 'top\n' },
        { kind: 'conflict', current: { from: 1, to: 2 }, incoming: { from: 1, to: 2 } },
      ],
      rebuilt: false,
    };
    await withApi(() => ok(read({ merge: atEnd })));
    await open();
    await click(hunk('A', 1));
    expect(output().state.doc.toString()).toBe('top\nmine');
    await click(hunk('B', 1));
    expect(output().state.doc.toString()).toBe('top\nmine\ntheirs\n');
    await click(hunk('B', 1));
    await click('[data-merge-save]');
    expect(ops).toEqual([
      { op: 'resolve', path: 'a.rs', how: { kind: 'text', text: 'top\nmine', version: VERSION } },
    ]);
  });

  it('takes a hunk out again, and writes the file’s own line breaks', async () => {
    await withApi(() => ok(read({ merge: merge('\r\n') })));
    await open();
    await click(hunk('A', 1));
    await click(hunk('A', 1));
    expect(status()).toBe('2 conflicts wait');
    await click(hunk('B', 1));
    await click(hunk('B', 2));
    await click('[data-merge-save]');
    expect(ops).toEqual([
      {
        op: 'resolve',
        path: 'a.rs',
        how: { kind: 'text', text: 'top\r\ntheirs\r\nmiddle\r\ntwo\r\nend\r\n', version: VERSION },
      },
    ]);
  });

  it('keeps what is typed into a hole; a tick takes its place again, Ctrl+Z gives it back', async () => {
    await withApi(() => ok(read()));
    await open();
    const view = output();
    // The first hole is the output's second line.
    const at = view.state.doc.line(2).from;
    view.dispatch({ changes: { from: at, insert: 'both' }, userEvent: 'input.type' });
    await settle();
    expect(status()).toBe('1 conflict waits');
    expect(view.state.doc.line(2).text).toBe('both');
    await click(hunk('A', 1));
    expect(view.state.doc.line(2).text).toBe('mine');
    undo(view);
    await settle();
    expect(view.state.doc.line(2).text).toBe('both');
    expect(status()).toBe('1 conflict waits');
    // A key cannot join a block with what stands around it.
    const before = view.state.doc.toString();
    view.dispatch({ changes: { from: at - 1, to: at }, userEvent: 'delete.backward' });
    expect(view.state.doc.toString()).toBe(before);
  });

  it('takes all of one side as one change, which Ctrl+Z takes back', async () => {
    await withApi(() => ok(read()));
    await open();
    await click('[data-merge-take-all]');
    const item = all('[role="menuitem"]').find((m) => m.textContent?.includes('All from B'));
    await click(item as HTMLElement);
    expect(output().state.doc.toString()).toBe('top\ntheirs\nmiddle\ntwo\nend\n');
    undo(output());
    await settle();
    expect(status()).toBe('2 conflicts wait');
  });

  it('keeps what was picked while the file is the same, and nothing of it once saved', async () => {
    let version = VERSION;
    await withApi(() => ok(read({ version })));
    const again = async () => {
      await cleanup();
      await open();
      return status();
    };
    await open();
    await click(hunk('A', 1));
    expect(await again(), 'what was picked is there again').toBe('1 conflict waits');
    // What is typed outside the conflicts is kept too; ticked and taken out again is nothing.
    output().dispatch({ changes: { from: 0, insert: '// ' }, userEvent: 'input.type' });
    await settle();
    expect(await again()).toBe('1 conflict waits');
    expect(output().state.doc.line(1).text).toBe('// top');
    // The file changed on disk meanwhile: it shows as it is now.
    version = { ...VERSION, mtimeMs: 2 };
    expect(await again()).toBe('2 conflicts wait');
    await click(hunk('A', 1));
    await click(hunk('B', 2));
    await click('[data-merge-save]');
    expect(ops.map((op) => op.op)).toEqual(['resolve']);
    expect(await again(), 'saved: nothing comes back').toBe('2 conflicts wait');
  });

  it('asks before Reset loses what was picked, then gives the file its conflict again', async () => {
    await withApi(() => ok(read()));
    await open();
    // Ticked and taken out again: nothing to lose.
    await click(hunk('B', 2));
    await click(hunk('B', 2));
    await click('[data-merge-reset]');
    expect(ops).toEqual([{ op: 'resolveReset', path: 'a.rs' }]);
    await click(hunk('A', 1));
    await click('[data-merge-reset]');
    expect(document.body.textContent).toContain('Reset a.rs to its conflict?');
    const confirm = all('[role="alertdialog"] button, [role="dialog"] button').find(
      (b) => b.textContent?.trim() === 'Reset to the conflict',
    );
    await trusted(confirm as HTMLElement);
    expect(ops).toEqual([
      { op: 'resolveReset', path: 'a.rs' },
      { op: 'resolveReset', path: 'a.rs' },
    ]);
  });

  it('leaves when the conflict was resolved elsewhere', async () => {
    let gone = false;
    let left = 0;
    await withApi(() => (gone ? refused('gone') : ok(read())));
    await open({ onresolved: () => left++ });
    gone = true;
    git.repo(REPO_ID)?.take(repoDetail());
    await settle();
    expect(left).toBe(1);
  });
});

describe('a file with no text of two sides', () => {
  it('is kept or deleted where one side deleted it', async () => {
    const gone = { label: 'side', exists: false, binary: false, size: 0 };
    await withApi(() =>
      ok(conflictView({ path: 'docs/a.md', kind: 'deletedByThem', incoming: gone, version: VERSION })),
    );
    show(MergeTool, { repoId: REPO_ID, path: 'docs/a.md' });
    await settle();
    expect($('[data-merge-card]').textContent).toContain('a.md was deleted in side and changed in main.');
    expect(all('[data-merge-save]')).toHaveLength(0);
    expect(all('[data-merge-way]').map((b) => b.textContent?.trim())).toEqual(['Keep it', 'Delete it']);
    await click('[data-merge-way="keep"]');
    expect(ops).toEqual([{ op: 'resolve', path: 'docs/a.md', how: { kind: 'keep' } }]);
  });

  it('takes one side whole where it is no text', async () => {
    const picture = { label: 'main', exists: true, binary: true, size: 120 };
    await withApi(() =>
      ok(conflictView({ path: 'logo.png', current: picture, incoming: { ...picture, label: 'side' } })),
    );
    show(MergeTool, { repoId: REPO_ID, path: 'logo.png' });
    await settle();
    expect($('[data-merge-card]').textContent).toContain('logo.png is not text');
    expect(all('[data-merge-way]').map((b) => b.textContent?.trim())).toEqual(['Take A', 'Take B']);
    await click('[data-merge-way="incoming"]');
    expect(ops).toEqual([{ op: 'resolve', path: 'logo.png', how: { kind: 'incoming' } }]);
  });
});
