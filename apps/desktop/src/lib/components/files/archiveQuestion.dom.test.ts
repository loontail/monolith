// The question of an archive operation: one dialog, "Replace N files?", naming the files there and
// those that stay as they are, with Replace as the answer Enter gives; Cancel answers no.

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, settle, show } from '@monolith/design-system/dom';
import type { RootInfo } from '$lib/ipc/bindings';
import { type Answer, archiveOps, type Question } from '$lib/workspace/archiveOps.svelte';
import ArchiveQuestion from './ArchiveQuestion.svelte';

const root = { id: 'r1', path: 'C:\\src\\atlas', name: 'atlas', kind: 'project' } as RootInfo;

const question = (over: Partial<Question['plan']> = {}): Question => ({
  what: 'extract',
  plan: {
    files: 3,
    bytes: 20,
    clashes: ['out/README.md', 'out/src/a.rs'],
    clashCount: 2,
    kept: ['out/notes.md'],
    large: [],
    rewrite: null,
    ...over,
  },
  folder: 'out',
  place: { kind: 'files', base: root.path },
  rewrite: null,
});

/** The answers given while `run` runs. */
async function answers(run: () => Promise<void>): Promise<(Answer | null)[]> {
  const got: (Answer | null)[] = [];
  const answer = archiveOps.answer.bind(archiveOps);
  archiveOps.answer = (a) => got.push(a);
  try {
    await run();
  } finally {
    archiveOps.answer = answer;
  }
  return got;
}

const q = <T extends Element>(selector: string) => document.querySelector<T>(selector);

afterEach(async () => {
  await cleanup();
  archiveOps.question = null;
});

describe('the archive question', () => {
  it('names the files it replaces and those that stay, and Replace is the answer Enter gives', async () => {
    const got = await answers(async () => {
      show(ArchiveQuestion as never, { question: question(), folder: 'out' });
      await settle();
      expect(q('[data-clash-dialog]')?.textContent).toContain('Replace 2 files?');
      const names = [...document.querySelectorAll('[data-clash-names] li')].map((li) =>
        li.textContent?.trim(),
      );
      expect(names).toEqual(['README.md', 'src/a.rs']);
      expect(q('[data-clash-kept]')?.textContent).toContain('notes.md');
      const replace = q<HTMLButtonElement>('[data-clash-confirm]');
      expect(document.activeElement).toBe(replace);
      replace?.click();
    });
    expect(got).toEqual([{ large: false }]);
  });

  it('answers no with Cancel', async () => {
    const got = await answers(async () => {
      show(ArchiveQuestion as never, { question: question({ kept: [] }), folder: 'out' });
      await settle();
      expect(q('[data-clash-kept]')).toBeNull();
      q<HTMLButtonElement>('[data-clash-dialog] [data-safe]')?.click();
    });
    expect(got).toEqual([null]);
  });

  it('asks about entries that unpack to far more alone, and brings them where ticked', async () => {
    const got = await answers(async () => {
      const plan = { clashes: [], clashCount: 0, kept: [], large: ['data/zeros.bin'] };
      show(ArchiveQuestion as never, { question: question(plan), folder: 'out' });
      await settle();
      expect(q('[data-clash-names]')).toBeNull();
      expect(q('[data-clash-confirm]')?.textContent?.replace(/\s+/gu, ' ').trim()).toBe('Extract Enter');
      q<HTMLElement>(
        '[data-archive-large] button, [data-archive-large] input, [data-archive-large]',
      )?.click();
      await settle();
      q<HTMLButtonElement>('[data-clash-confirm]')?.click();
    });
    expect(got).toEqual([{ large: true }]);
  });

  it('says what a move inside an archive leaves where it is, with Move off where nothing moves', async () => {
    const got = await answers(async () => {
      const plan = { files: 0, clashes: [], clashCount: 0, kept: ['data'] };
      show(ArchiveQuestion as never, { question: { ...question(plan), what: 'edit' }, folder: 'assets' });
      await settle();
      expect(q('[data-clash-dialog]')?.textContent).toContain('Move here?');
      expect(q('[data-clash-kept]')?.textContent).toContain('data stays where it is');
      expect(q<HTMLButtonElement>('[data-clash-confirm]')?.disabled).toBe(true);
      q<HTMLButtonElement>('[data-clash-dialog] [data-safe]')?.click();
    });
    expect(got).toEqual([null]);
  });
});
