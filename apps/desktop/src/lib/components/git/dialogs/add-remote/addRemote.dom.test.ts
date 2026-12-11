// Add a remote: the parent of the fork stands chosen as upstream, a repository that is a remote
// already cannot be chosen, Add remote adds the address its options show and fetches it; Create and
// add makes the repository without a push unless ticked, and what the host refused stays in the form.

import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { useGitApi, type GitOp, type HostedRepoView, type OpResult } from '$lib/git/api';
import { fakeGitApi, ok, repoDetail, repoView } from '$lib/git/fake';
import { GitOps } from '$lib/git/ops.svelte';
import { RepoState } from '$lib/git/repo.svelte';
import { GitStorage } from '$lib/git/storage';
import { $, all, cleanup, click, settle } from '@monolith/design-system/dom';
import AddRemoteDialog from './AddRemoteDialog.svelte';

let shown: ReturnType<typeof mount> | null = null;
afterEach(async () => {
  if (shown) await unmount(shown);
  shown = null;
  await cleanup();
});

const repo = (full: string, over: Partial<HostedRepoView> = {}): HostedRepoView => {
  const cut = full.lastIndexOf('/');
  return {
    owner: full.slice(0, cut),
    name: full.slice(cut + 1),
    description: '',
    visibility: 'private',
    fork: false,
    parent: null,
    https: `https://github.com/${full}.git`,
    ssh: `git@github.com:${full}.git`,
    pushed: 0,
    push: true,
    ...over,
  };
};

async function opened(failure: string | null = null) {
  const ops: GitOp[] = [];
  const api = fakeGitApi({
    gitRemoteHosts: () =>
      ok({
        profileId: 'p1',
        profile: 'Personal',
        hosts: [
          {
            hostId: 'gh',
            kind: 'github',
            name: 'GitHub',
            address: 'github.com',
            login: 'sreed',
            access: 'ready',
            canCreate: true,
            visibilities: ['private', 'public', 'internal'],
            ssh: false,
            picture: null,
          },
        ],
      }),
    gitRemoteRepos: () =>
      ok({
        hostId: 'gh',
        owners: ['sreed', 'acme'],
        repos: [repo('sreed/atlas', { fork: true }), repo('atlas-dev/atlas'), repo('acme/web')],
        truncated: false,
        picture: null,
      }),
    gitRemoteParent: () =>
      ok({ hostId: 'gh', remote: 'origin', fork: 'sreed/atlas', repo: repo('atlas-dev/atlas') }),
    gitOp: (_id, op) => {
      ops.push(op as GitOp);
      const failed: OpResult = {
        kind: 'failed',
        failure: { code: failure ?? '', subject: null, files: [], line: 'refused', output: false, op: 1 },
        detail: null,
      };
      return ok<OpResult>(
        failure && op.op === 'remoteCreate'
          ? failed
          : { kind: 'done', detail: repoDetail(), refsMoved: false, note: null },
      );
    },
  });
  useGitApi(api);
  const gitOps = new GitOps({ api, channel: () => ({ onmessage: () => {} }) as never });
  const storage = new GitStorage({ getItem: () => null, setItem: () => {} });
  const state = new RepoState(repoView(), { api, ops: gitOps, storage });
  state.take(
    repoDetail({
      remotes: [
        {
          name: 'origin',
          address: 'git@github.com:sreed/atlas.git',
          pushAddress: null,
          host: 'github.com',
          kind: 'github',
          hostId: 'gh',
          web: null,
        },
      ],
    }),
  );
  let closed = 0;
  shown = mount(AddRemoteDialog, {
    target: document.body,
    props: { open: true, repo: state, onclose: () => closed++ },
  });
  flushSync();
  for (let i = 0; i < 5; i++) await settle();
  return { ops, closed: () => closed };
}

const button = (name: string) => {
  const found = all('button').find((b) => b.textContent?.trim() === name);
  if (!found) throw new Error(`no ${name}`);
  return found as HTMLButtonElement;
};
const nameField = () => $('input[data-remote-name]') as HTMLInputElement;
const tab = (name: string) => {
  const found = all('[role="tab"]').find((b) => b.textContent?.trim() === name);
  if (!found) throw new Error(`no tab ${name}`);
  return found;
};
const row = (name: string) => {
  const found = all('[role="menuitemradio"]').find((r) => r.textContent?.trim().startsWith(name));
  if (!found) throw new Error(`no row ${name}`);
  return found;
};

describe('Add a remote', () => {
  it('chooses the fork’s parent as upstream and adds its address, then fetches it', async () => {
    const { ops, closed } = await opened();
    expect(nameField().value).toBe('upstream');
    expect(document.body.textContent).toContain('origin is taken; the parent of a fork is usually upstream');
    // The fork is origin already: it says so, and is no choice.
    const fork = $('[data-remote-repo="gh:sreed/atlas"]');
    expect(fork.getAttribute('aria-disabled')).toBe('true');
    expect(fork.textContent).toContain('Already here as origin');
    // The foot's line says the kind of address and what follows; it opens to show them.
    expect($('[data-remote-options]').textContent?.trim()).toBe('HTTPS · fetch after adding');
    await click('[data-remote-options]');
    expect($('[data-remote-address]').textContent?.trim()).toBe('https://github.com/atlas-dev/atlas.git');
    await click(button('Add remote'));
    for (let i = 0; i < 3; i++) await settle();
    expect(closed()).toBe(1);
    expect(ops).toEqual([
      { op: 'remoteAdd', name: 'upstream', address: 'https://github.com/atlas-dev/atlas.git' },
      { op: 'fetch', remote: 'upstream' },
    ]);
  });

  it('opens its choices from a link at the foot, which says whether they are open', async () => {
    await opened();
    const link = $('[data-remote-options]');
    // A link: the words in the link's colour, flush with the content, no button's ground.
    expect(link.classList.contains('link')).toBe(true);
    expect(link.getAttribute('aria-expanded')).toBe('false');
    expect(all('[data-remote-more]')).toEqual([]);
    await click(link);
    expect(link.getAttribute('aria-expanded')).toBe('true');
    expect($('[data-remote-more]').id).toBe(link.getAttribute('aria-controls'));
    await click(link);
    expect(link.getAttribute('aria-expanded')).toBe('false');
    expect(all('[data-remote-more]')).toEqual([]);
    // Manage, in the line under the title, is a link too: its line is the link look's own.
    const manage = $('[data-remote-manage]');
    expect(manage.classList.contains('link')).toBe(true);
    expect(manage.className).not.toMatch(/(?:^|\s)(?:underline|decoration-\S+)(?:\s|$)/);
  });

  it('names a remote of another owner by the owner, and takes the name typed', async () => {
    const { ops } = await opened();
    await click('[data-remote-repo="gh:acme/web"]');
    expect(nameField().value).toBe('acme');
    expect(document.body.textContent).toContain('origin is taken, so the owner’s name');
    nameField().value = 'origin';
    nameField().dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(document.body.textContent).toContain('There is already a remote with this name');
    expect(button('Add remote').disabled).toBe(true);
    expect(ops).toEqual([]);
  });

  it('waits for what the tab asks, and says so in the action’s tooltip', async () => {
    await opened();
    await click(tab('By address'));
    expect($('[data-remote-submit]').getAttribute('data-tip')).toBe('Type an address');
    expect($('[data-remote-submit]').getAttribute('aria-description')).toBe('Type an address');
    expect(all('[data-dialog-why]')).toEqual([]);
    expect($('[data-remote-options]').textContent?.trim()).toBe('Fetch after adding');
    await click(tab('From your integrations'));
    expect($('[data-remote-submit]').getAttribute('data-tip')).toBe(null);
  });

  it('creates a repository without a push unless ticked, and keeps what the host refused in the form', async () => {
    const { ops, closed } = await opened('cannotCreate');
    // The owner the list shows is where a new one goes.
    await click('[data-remote-sources]');
    await click(row('acme'));
    expect($('[data-remote-sources]').textContent?.trim()).toBe('acme');
    await click(tab('New repository'));
    expect($('[data-remote-pane]').getAttribute('data-remote-pane')).toBe('create');
    expect(($('input[data-remote-new-name]') as HTMLInputElement).value).toBe('atlas');
    expect(nameField().value).toBe('acme');
    await click(button('Create and add'));
    for (let i = 0; i < 3; i++) await settle();
    expect(ops).toEqual([
      {
        op: 'remoteCreate',
        to: {
          hostId: 'gh',
          owner: 'acme',
          name: 'atlas',
          description: '',
          visibility: 'private',
          remote: 'acme',
          ssh: false,
          push: false,
        },
      },
    ]);
    expect(closed()).toBe(0);
    expect(document.body.textContent).toContain('sreed can’t create repositories in acme');
    expect(button('Create and add').disabled).toBe(true);
  });
});
