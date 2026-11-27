// Clone into this folder (docs/design/redesign/git.md 2.9) over the dev mocks: its profile button shows
// the profile the core gives a clone of the address typed (git-profiles.md 6.6) until the user picks
// one, and the clone is made as the one it shows.

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { gitOps } from '$lib/git';
import { gitProfiles } from '$lib/git-profiles';
import { app } from '$lib/stores';
import { $, all, cleanup, click, settle, show } from '../../ui/dom';
import CloneDialog from './CloneDialog.svelte';

const chip = () => $('[data-clone-profile] [data-identity-picker]');
const until = async (done: () => boolean) => {
  for (let i = 0; i < 100 && !done(); i++) await settle();
};
const shows = async (label: string) => {
  await until(() => chip().getAttribute('aria-label') === `Commit and push as ${label}`);
  return chip().getAttribute('aria-label');
};
async function type(text: string) {
  const field = $('input[data-git-address]') as HTMLInputElement;
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}

beforeAll(async () => {
  await installDevMocks('ref,git-none');
  await app.load();
  await gitProfiles.ensure();
}, 60_000);

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanup();
});

describe('the profile of a clone', () => {
  it('follows the host of the address, keeps a pick, and clones as what it shows', async () => {
    const project = app.projects[0]?.id ?? '';
    show(CloneDialog, { open: true, projectId: project, onclose: () => {} });
    await until(() => all('[data-clone-profile] [data-identity-picker]').length > 0);
    expect(await shows('Personal')).toBe('Commit and push as Personal');
    // Only Work is connected to the company's GitHub.
    await type('https://github.work.example/team/infra.git');
    expect(await shows('Work')).toBe('Commit and push as Work');
    const clone = vi.spyOn(gitOps, 'clone').mockResolvedValue({
      kind: 'failed',
      failure: { code: 'cancelled', subject: null, files: [], line: '', output: false, op: 1 },
      detail: null,
    });
    $('[data-clone-profile]').closest('[role="dialog"]')?.querySelector('form')?.requestSubmit();
    await settle();
    expect(clone.mock.calls[0]?.[3]).toBe('work');
    // A pick stays whatever is typed.
    await click(chip());
    await until(() => all('[role="menuitemradio"]').length > 0);
    await click(
      all('[role="menuitemradio"]').find((r) => r.textContent?.includes('Open source')) as HTMLElement,
    );
    await type('https://gitlab.com/o/r.git');
    expect(await shows('Open source')).toBe('Commit and push as Open source');
  });

  it('is left to the core when Clone comes before the answer for the address typed', async () => {
    const project = app.projects[0]?.id ?? '';
    show(CloneDialog, { open: true, projectId: project, onclose: () => {} });
    await until(() => all('[data-clone-profile] [data-identity-picker]').length > 0);
    expect(await shows('Personal')).toBe('Commit and push as Personal');
    // The core has not answered for the company's address yet.
    vi.spyOn(gitProfiles, 'cloneProfile').mockImplementation(() => new Promise(() => {}));
    const clone = vi.spyOn(gitOps, 'clone').mockResolvedValue({
      kind: 'failed',
      failure: { code: 'cancelled', subject: null, files: [], line: '', output: false, op: 1 },
      detail: null,
    });
    await type('https://github.work.example/team/infra.git');
    $('[data-clone-profile]').closest('[role="dialog"]')?.querySelector('form')?.requestSubmit();
    await settle();
    expect(clone.mock.calls[0]?.[3]).toBeNull();
  });
});
