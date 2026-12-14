// "Would overwrite": the title names what was tried and how many files are in its way, three of them
// show with "N more" to see the rest, the line under the title says the changes are kept either way,
// and Enter (the focus on opening) stashes them; Bring them along is the other answer.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { gitOps } from '$lib/git';
import type { GitOp } from '$lib/git/api';
import type { Ask } from '$lib/git/ops.svelte';
import { $, all, cleanup, click, settle, show } from '@monolith/design-system/dom';
import AskDialog from './AskDialog.svelte';

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanup();
});

const files = (n: number) => Array.from({ length: n }, (_, i) => `crates/runtime/src/file${i + 1}.rs`);
function ask(op: GitOp, changed: string[], untracked: string[] = []): Ask {
  const repo = { view: { name: 'atlas' }, detail: { upstream: { name: 'origin/main' } }, head: null };
  return { target: repo, op, need: { kind: 'overwritten', files: changed, untracked } } as unknown as Ask;
}
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/gu, ' ').trim() ?? '';
const by = (attribute: string) =>
  document.getElementById($('[data-overwritten]').getAttribute(attribute) ?? '');
const title = () => text(by('aria-labelledby'));
const line = () => text(by('aria-describedby'));

describe('changes in the way', () => {
  it('names what was tried, shows three files and the rest on a click', async () => {
    show(AskDialog, {
      ask: ask({ op: 'switch', to: { kind: 'local', name: 'task/usage-ring' } }, files(40)),
      open: true,
    });
    await settle();
    expect(title()).toBe('Switching to task/usage-ring would overwrite 40 files');
    expect(line()).toBe('Your changes are kept either way.');
    const rows = all('[data-few-file]');
    expect(rows.map(text)).toEqual([
      'file1.rs crates/runtime/src',
      'file2.rs crates/runtime/src',
      'file3.rs crates/runtime/src',
    ]);
    expect(text($('[data-few-more]'))).toBe('37 more');
    await click('[data-few-more]');
    expect(all('[data-few-file]')).toHaveLength(40);
    expect(all('[data-few-more]')).toHaveLength(0);
  });

  it('says one file of a pull, a new one, with its folder', async () => {
    show(AskDialog, { ask: ask({ op: 'pull' }, [], ['crates/runtime/tests/resize.rs']), open: true });
    await settle();
    expect(title()).toBe('Pulling from origin/main would overwrite 1 file');
    expect(all('[data-few-file]').map(text)).toEqual(['resize.rs crates/runtime/tests']);
    expect(all('[data-few-more]')).toHaveLength(0);
  });

  it('gives Enter to Stash them; Bring them along carries them', async () => {
    const answer = vi.spyOn(gitOps, 'answer').mockResolvedValue(undefined as never);
    show(AskDialog, { ask: ask({ op: 'merge', name: 'main' }, files(2)), open: true });
    await settle();
    const buttons = all('[data-overwritten] button').filter((b) => !b.hasAttribute('data-dialog-close'));
    expect(buttons.map(text)).toEqual(['Cancel', 'Bring them along', 'Stash them Enter']);
    expect(document.activeElement).toBe($('[data-stash]'));
    await click('[data-carry]');
    expect(answer).toHaveBeenLastCalledWith({ kind: 'carry' });
    await click('[data-stash]');
    expect(answer).toHaveBeenLastCalledWith({ kind: 'stash' });
  });
});

describe('what a discard loses', () => {
  it('lists each file by its name, then its folder, and every one of them a click away', async () => {
    const asked = {
      target: { view: { name: 'atlas' }, detail: null, head: null },
      op: { op: 'discardAll' },
      need: {
        kind: 'discard',
        files: files(11),
        untracked: ['apps/storefront/src/screens/InvoiceLineItemDiscountBreakdown.test.tsx'],
        snapshotMissing: [],
      },
    } as unknown as Ask;
    show(AskDialog, { ask: asked, open: true });
    await settle();
    expect(all('[data-few-file]').map(text).slice(0, 2)).toEqual([
      'file1.rs crates/runtime/src',
      'file2.rs crates/runtime/src',
    ]);
    expect(text($('[data-few-more]'))).toBe('4 more');
    await click('[data-few-more]');
    expect(all('[data-few-file]').map(text).at(-1)).toBe(
      'InvoiceLineItemDiscountBreakdown.test.tsx apps/storefront/src/screens',
    );
  });
});
