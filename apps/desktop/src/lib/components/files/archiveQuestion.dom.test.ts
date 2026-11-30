// The question of an archive operation: Compare stands beside the answers where a taken name is a
// file on both sides, never for a folder; it answers nothing.

import { afterEach, describe, expect, it } from 'vitest';
import { $, cleanup, settle, show } from '$lib/components/ui/dom';
import type { RootInfo } from '$lib/ipc/bindings';
import { useWorkspace, workspaceBindings } from '$lib/workspace';
import { archiveOps, type Question } from '$lib/workspace/archiveOps.svelte';
import ArchiveQuestion from './ArchiveQuestion.svelte';

const root = { id: 'r1', path: 'C:\\src\\atlas', name: 'atlas', kind: 'project' } as RootInfo;

const question = (compare: Question['plan']['compare']): Question => ({
  what: 'extract',
  plan: { files: 2, bytes: 20, clashes: ['out/README.md'], clashCount: 1, large: [], rewrite: null, compare },
  folder: 'out',
  place: { kind: 'files', base: root.path },
  rewrite: null,
  sides: { archive: { root, path: 'a.zip' }, disk: root },
});

afterEach(async () => {
  await cleanup();
  archiveOps.question = null;
});

describe('the archive question', () => {
  it('offers Compare for a taken file, and answers nothing with it', async () => {
    let answered = false;
    const asked: string[] = [];
    const answer = archiveOps.answer.bind(archiveOps);
    archiveOps.answer = () => (answered = true);
    useWorkspace({
      ...workspaceBindings,
      previewArchiveEntry: async (_root: string, path: string, index: number) => {
        asked.push(`${path}|${index}`);
        return { status: 'error', error: { code: 'encrypted', message: '' } } as never;
      },
      fsReadText: async () => ({ status: 'error', error: { code: 'binary', message: '' } }) as never,
    });
    try {
      show(ArchiveQuestion as never, {
        question: question([{ entry: 3, path: 'out/README.md' }]),
        folder: 'out',
      });
      await settle();
      const compare = $('[data-archive-compare-open]');
      expect(compare.textContent?.trim()).toBe('Compare');
      expect(compare.getAttribute('aria-haspopup')).toBe('dialog');
      compare.click();
      for (let i = 0; i < 20 && !document.querySelector('[data-archive-compare="failed"]'); i++)
        await settle();
      expect(document.querySelector('[data-archive-compare="failed"]')).not.toBeNull();
      expect(asked).toEqual(['a.zip|3']);
      expect(answered).toBe(false);
      expect(document.querySelector('[data-archive-question]')).not.toBeNull();
    } finally {
      archiveOps.answer = answer;
      useWorkspace(workspaceBindings);
    }
  });

  it('offers no Compare where the taken name is a folder', async () => {
    show(ArchiveQuestion as never, { question: question([]), folder: 'out' });
    await settle();
    expect(document.querySelector('[data-archive-compare-open]')).toBeNull();
    expect(document.querySelector('[data-archive-question]')).not.toBeNull();
  });
});
