// "Chats may continue in" in Settings, AI accounts (docs/design/redesign/accounts-settings.md 2.5, A5):
// each switch is its own while its change is on its way, and says why when it was not made, until
// its own next change.

import { afterEach, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ACCOUNT } from '$lib/dev/mocks/reference';
import type { CommandError } from '$lib/runtime/types';
import { accounts } from '$lib/stores';
import { $, cleanup, click, settle, show } from '../ui/dom';
import ContinueRules from './ContinueRules.svelte';

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanup();
});

it('keeps each switch apart: one on its way, another that was refused', async () => {
  await installDevMocks('ref');
  await accounts.load();
  const work = accounts.view(ACCOUNT.W);
  if (!work) throw new Error('no Claude Work');
  let answer: (refused: CommandError | null) => void = () => undefined;
  const set = vi
    .spyOn(accounts, 'setContinue')
    .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    .mockResolvedValueOnce({ kind: 'storage', code: 'storage', message: 'the disk is full' } as CommandError);
  show(ContinueRules, { view: work });
  await settle();
  const knob = (id: string) => $(`[data-setting-row="continue-${id}"] [role="switch"]`);
  const row = (id: string) => $(`[data-setting-row="continue-${id}"]`);
  await click(knob(ACCOUNT.P));
  await click(knob(ACCOUNT.C));
  await settle();
  expect(set.mock.calls.map((c) => c[1])).toEqual([ACCOUNT.P, ACCOUNT.C]);
  // The first is still on its way; the second was refused and says why.
  expect(knob(ACCOUNT.P).getAttribute('aria-busy')).toBe('true');
  expect(knob(ACCOUNT.C).getAttribute('aria-busy')).not.toBe('true');
  expect(row(ACCOUNT.C).textContent).toContain('Not saved: the disk is full');
  answer(null);
  await settle();
  expect(knob(ACCOUNT.P).getAttribute('aria-busy')).not.toBe('true');
  expect(row(ACCOUNT.P).textContent).not.toContain('Not saved');
  // The refusal stays on its own row until that row changes again.
  expect(row(ACCOUNT.C).textContent).toContain('Not saved: the disk is full');
});
