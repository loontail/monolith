// The graph's stashes in a DOM: one made on a commit that no name reaches any more is drawn all the
// same, and a stash picked among the names is gone to once, not again each time the tab is seen.

import { flushSync, mount, unmount, type Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git } from '$lib/git';
import { stashKey } from '$lib/git/refs';
import type { RepoState } from '$lib/git/repo.svelte';
import { $ as one, all, settle } from '@monolith/design-system/dom';
import GraphOf from './GraphView.svelte';

const GraphView = GraphOf as unknown as Component<Record<string, unknown>>;

let mounted: Record<string, unknown>[] = [];
let stop = () => {};
afterEach(async () => {
  stop();
  for (const component of mounted) await unmount(component);
  mounted = [];
  document.body.replaceChildren();
  await settle();
});

/** The atlas' graph, as a Git tab shows it; `props.visible` hides and shows it again. */
async function graphOf(flags: string): Promise<{ repo: RepoState; props: { visible: boolean } }> {
  await installDevMocks(flags);
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const repo = view ? git.repo(view.id) : undefined;
  if (!repo) throw new Error('no atlas');
  stop = repo.look('tab');
  await repo.refresh();
  await repo.needRefs();
  const props = $state({ projectId: ATLAS, repo, visible: true });
  mounted.push(mount(GraphView, { target: document.body, props }));
  flushSync();
  await settle();
  return { repo, props };
}

const stashOf = (repo: RepoState, message: string) => {
  const stash = repo.refs?.stashes.find((s) => s.message === message);
  if (!stash?.base) throw new Error(`no stash ${message}`);
  return { ...stash, base: stash.base };
};

describe('a stash in the graph', () => {
  it('stands on a commit that no branch, tag or HEAD reaches', async () => {
    const { repo } = await graphOf('ref,git-stash-orphan');
    const stash = stashOf(repo, 'WIP on spike/renderer');
    // Picked among the names: the graph has its row, and the commit it was made on after it.
    repo.select({ kind: 'stash', oid: stash.oid }, stashKey(stash.oid));
    await settle();
    const box = one('[data-git-rows]');
    expect(box.scrollTop).toBeGreaterThan(0);
    // The rows there are drawn once the box tells it scrolled.
    box.dispatchEvent(new Event('scroll'));
    await settle();
    const rows = all('[data-git-rows] [data-git-row]');
    const at = rows.findIndex((r) => r.dataset.gitRow === stash.oid);
    expect(at).toBeGreaterThan(0);
    expect(rows[at]?.hasAttribute('data-git-stash-row')).toBe(true);
    expect(rows[at + 1]?.dataset.gitRow).toBe(stash.base);
    expect(rows[at + 1]?.textContent).toContain('Spike the old renderer');
    expect(repo.graph.more).toBe(false);
  });

  it('picked among the names is gone to once, not each time the tab is seen again', async () => {
    const { repo, props } = await graphOf('ref');
    const stash = stashOf(repo, 'WIP on main');
    const box = one('[data-git-rows]');
    repo.select({ kind: 'stash', oid: stash.oid }, stashKey(stash.oid));
    await settle();
    expect(box.scrollTop).toBeGreaterThan(0);
    // The user scrolls back to the top, looks at a chat and comes back.
    box.scrollTop = 0;
    box.dispatchEvent(new Event('scroll'));
    await settle();
    props.visible = false;
    await settle();
    props.visible = true;
    await settle();
    expect([repo.selection, box.scrollTop]).toEqual([{ kind: 'stash', oid: stash.oid }, 0]);
  });
});
