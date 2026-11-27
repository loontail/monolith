// Who a clone is made as (docs/design/redesign/git.md 2.9, 6.15): the profile button shows what the core
// gives a new repository of the address's host, a pick wins, and a clone sent before the button
// caught up with the address leaves the choice to the core, which reads the address it clones.

import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { gitProfiles } from '$lib/git-profiles';
import { gitApi, gitBindings, useGitApi, type GitApi } from '$lib/git/api';
import { ok } from '$lib/git/fake';
import { $, all, cleanup, click, settle } from '../../ui/dom';
import CloneDialog from './CloneDialog.svelte';

const CORP = 'https://gitlab.corp.example/team/x.git';

let shown: ReturnType<typeof mount> | null = null;
let cloned: (string | null)[] = [];
let asked: string[] = [];

beforeEach(async () => {
  await installDevMocks('ref');
  await gitProfiles.ensure();
  // The pictures' world, but the core gives Work to the host only Work is connected to.
  const keys = Object.keys(gitBindings) as (keyof GitApi)[];
  const base = Object.fromEntries(keys.map((key) => [key, gitApi[key]])) as unknown as GitApi;
  cloned = [];
  asked = [];
  useGitApi({
    ...base,
    gitCloneProfile: async (_project, url) => {
      asked.push(url);
      return ok<string | null>(url.includes('gitlab.corp.example') ? 'work' : 'personal');
    },
    gitClone: async (_project, _url, profile) => {
      cloned.push(profile);
      const failure = { code: 'cancelled', subject: null, files: [], line: '', output: false, op: 1 };
      return ok({ kind: 'failed' as const, failure, detail: null });
    },
  });
  shown = mount(CloneDialog, {
    target: document.body,
    props: { open: true, projectId: ATLAS, onclose: () => {} },
  });
  flushSync();
  await settle();
});

afterEach(async () => {
  if (shown) await unmount(shown);
  shown = null;
  await cleanup();
});

const chip = () => $('[data-identity-picker]');
const later = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Until the button names a profile, or a second has gone. */
async function named(label: string): Promise<void> {
  for (let i = 0; i < 40 && !chip().textContent?.includes(label); i++) {
    await later(50);
    await settle();
  }
  expect(chip().textContent).toContain(label);
}

async function type(text: string): Promise<void> {
  const field = $('[data-git-address]') as HTMLInputElement;
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}

async function cloneNow(): Promise<void> {
  const button = all('button').find((b) => b.textContent?.trim() === 'Clone');
  if (!button) throw new Error('no Clone');
  await click(button);
  await settle();
}

describe('the profile of a clone', () => {
  it('follows the host of the address, and waits while that is asked', async () => {
    await named('Personal');
    await type(CORP);
    expect(chip().dataset.identityPicker).toBe('unknown');
    await named('Work');
    expect(asked.at(-1)).toBe(CORP);
    await cloneNow();
    expect(cloned).toEqual([null]);
  });

  it('is the one picked, whatever the host', async () => {
    await type(CORP);
    await named('Work');
    await click(chip());
    const row = all('[role="menuitemradio"]').find((r) => r.textContent?.includes('Open source'));
    if (!row) throw new Error('no Open source');
    await click(row);
    await named('Open source');
    await cloneNow();
    expect(cloned).toEqual(['oss']);
  });

  it('is left to the core when Clone comes before the button caught up', async () => {
    await named('Personal');
    await type(CORP);
    await cloneNow();
    expect(cloned).toEqual([null]);
  });
});
