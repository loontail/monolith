// Publish after the host said it has the name (docs/design/redesign/git.md 2.9, 6.13): the dialog says so
// only of that name of that owner on that host, and another owner publishes.

import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { useGitApi, type PublishTo } from '$lib/git/api';
import { fakeGitApi, ok, repoView } from '$lib/git/fake';
import { GitOps } from '$lib/git/ops.svelte';
import { RepoState } from '$lib/git/repo.svelte';
import { GitStorage } from '$lib/git/storage';
import { $, all, cleanup, click, press, settle } from '../../ui/dom';
import PublishDialog from './PublishDialog.svelte';

let shown: ReturnType<typeof mount> | null = null;
afterEach(async () => {
  if (shown) await unmount(shown);
  shown = null;
  await cleanup();
});

const TAKEN = 'There is already a repository with this name';

async function publish(to: PublishTo) {
  const api = fakeGitApi({
    gitPublishOptions: () =>
      ok({ hosts: [{ hostId: 'h1', name: 'GitHub', login: 'sam', owners: ['sam', 'acme'] }], name: 'proj' }),
  });
  useGitApi(api);
  const ops = new GitOps({ api, channel: () => ({ onmessage: () => {} }) as never });
  const storage = new GitStorage({ getItem: () => null, setItem: () => {} });
  const repo = new RepoState(repoView(), { api, ops, storage });
  const sent: PublishTo[] = [];
  shown = mount(PublishDialog, {
    target: document.body,
    props: {
      open: true,
      repo,
      tried: { to, problem: 'repoExists' },
      onpublish: (chosen: PublishTo) => sent.push(chosen),
      onclose: () => {},
    },
  });
  flushSync();
  await settle();
  return sent;
}

const button = (name: string) => {
  const found = all('button').find((b) => b.textContent?.trim() === name);
  if (!found) throw new Error(`no ${name}`);
  return found as HTMLButtonElement;
};

describe('a name the host has', () => {
  const tried: PublishTo = { kind: 'host', hostId: 'h1', owner: 'sam', name: 'proj', private: true };

  it('is said of that owner, and another owner takes it', async () => {
    const sent = await publish(tried);
    expect(document.body.textContent).toContain(TAKEN);
    expect(button('Publish').disabled).toBe(true);
    await choose('sam', 'acme');
    expect(document.body.textContent).not.toContain(TAKEN);
    expect(button('Publish').disabled).toBe(false);
    // The owner that has it says so again.
    await choose('acme', 'sam');
    expect(document.body.textContent).toContain(TAKEN);
    await choose('sam', 'acme');
    await click(button('Publish'));
    expect(sent).toEqual([{ ...tried, owner: 'acme' }]);
  });
});

/** Picks `to` in the Owner field, which shows `from`. */
async function choose(from: string, to: string) {
  $(`button[aria-label="Owner: ${from}"]`).focus();
  await press('Enter');
  const row = all('[role="menuitemradio"]').find((r) => r.textContent?.trim() === to);
  if (!row) throw new Error(`no ${to}`);
  await click(row);
}
