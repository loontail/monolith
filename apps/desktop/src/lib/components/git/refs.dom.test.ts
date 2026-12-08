// The refs of a checkout in a DOM (the Git head's Filters popover): each group under its head, a
// menu's line between two, how many it holds beside its name ("401+" where git lists no more tags),
// none beside a group that holds only a row of how it stands (Add a remote, the pull requests
// loading), and a long group fading where it has more than it shows.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { DAY } from '$lib/age';
import { git, gitDialogs } from '$lib/git';
import type { RepoState } from '$lib/git/repo.svelte';
import { $, all, cleanup, settle, show } from '../ui/dom';
import RefsOf from './RefsList.svelte';

const RefsList = RefsOf as unknown as Component<Record<string, unknown>>;

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanup();
});

async function refsOf(flags: string): Promise<RepoState> {
  await installDevMocks(flags);
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const repo = view ? git.repo(view.id) : undefined;
  if (!repo) throw new Error('no atlas');
  // The refs and the pull requests are read while a tab shows the checkout.
  onTestFinished(repo.look('tab'));
  await repo.refresh(true);
  await repo.needRefs();
  show(RefsList, { projectId: ATLAS, repo });
  await vi.waitFor(() => expect(all('[data-ref-group]').length).toBeGreaterThan(1));
  await settle();
  return repo;
}
const count = (group: string) =>
  document.querySelector(`[data-ref-group="${group}"] [data-ref-count]`)?.textContent?.trim() ?? null;

describe('the refs’ groups', () => {
  it('are groups under their heads, a menu’s line between two, each with how many it holds beside its name', async () => {
    const repo = await refsOf('ref');
    const groups = all('[data-ref-group]');
    // A line before every group but the first, from the popover’s one edge to the other.
    expect(groups.map((g) => g.previousElementSibling?.hasAttribute('data-ref-line') ?? false)).toEqual(
      groups.map((_, i) => i > 0),
    );
    expect($('[data-ref-line]').className).toContain('-mx-1.5');
    expect(count('local')).toBe(String(repo.refs?.locals.length));
    expect(count('remote')).toBe(String(repo.refs?.remotes.flatMap((r) => r.branches).length));
    expect(count('tags')).toBe(String(repo.refs?.tags.length));
    // Beside the name, quieter, 8 px after it.
    const figure = $('[data-ref-group="local"] [data-ref-count]');
    expect(figure.className).toContain('text-muted');
    expect(figure.previousElementSibling?.textContent).toBe('Local');
  });

  it('says how many tags with a "+" where git lists no more of them, and fades a long group', async () => {
    const tall = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.matches('[data-ref-rows]') ? 4000 : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.matches('[data-ref-rows]') ? 271 : 0;
    });
    const repo = await refsOf('ref,git-refs-many');
    tall.mockRestore();
    expect(count('tags')).toBe(`${repo.refs?.tags.length}+`);
    const local = $('[data-ref-rows="local"]');
    expect(local.hasAttribute('data-fade')).toBe(true);
    expect([local.hasAttribute('data-more-above'), local.hasAttribute('data-more-below')]).toEqual([
      false,
      true,
    ]);
  });

  it('has no count beside Add a remote', async () => {
    await refsOf('ref,git-local');
    expect(all('[data-ref-group="remote"] [data-ref-row="addRemote"]')).toHaveLength(1);
    expect(count('remote')).toBeNull();
  });

  it('has no count beside the pull requests while they ask for a sign-in', async () => {
    await refsOf('ref,git-prs:signin');
    await vi.waitFor(() => expect(all('[data-ref-group="prs"] [data-ref-row="prsSignIn"]')).toHaveLength(1));
    expect(count('prs')).toBeNull();
  });
});

describe('a row pressed with the mouse', () => {
  const down = () =>
    new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' });
  const clickOf = (detail: number) => new MouseEvent('click', { bubbles: true, cancelable: true, detail });

  it('selects its ref as the button goes down; its click selects nothing more', async () => {
    const repo = await refsOf('ref');
    const row = all('[data-ref-group="local"] [data-ref-row]').find(
      (r) => !r.hasAttribute('data-ref-current'),
    );
    if (!row) throw new Error('no branch but the one checked out');
    const shown = vi.spyOn(repo, 'show');
    row.dispatchEvent(down());
    await settle();
    expect(repo.ref).toBe(row.dataset.refRow);
    expect(row.getAttribute('aria-selected')).toBe('true');
    row.dispatchEvent(clickOf(1));
    await settle();
    expect(shown).toHaveBeenCalledTimes(1);
  });

  it('that does something does it on the click, as a button does', async () => {
    await refsOf('ref,git-local');
    const opened = vi.spyOn(gitDialogs, 'open').mockImplementation(() => {});
    const row = $('[data-ref-row="addRemote"]');
    row.dispatchEvent(down());
    await settle();
    expect(opened).not.toHaveBeenCalled();
    row.dispatchEvent(clickOf(1));
    await settle();
    expect(opened).toHaveBeenCalledTimes(1);
  });
});

describe('a stash’s row', () => {
  it('says how old it is, quietly, so two with the same message are told apart', async () => {
    const repo = await refsOf('ref');
    const refs = repo.refs;
    const first = refs?.stashes[0];
    if (!refs || !first) throw new Error('no stash');
    const older = { ...first, index: 1, oid: 'b'.repeat(40), at: first.at - 3 * DAY };
    repo.refs = { ...refs, stashes: [first, older] };
    await settle();
    const rows = all('[data-ref-group="stashes"] [data-ref-row^="stash"]');
    expect(rows.map((r) => r.querySelector('[data-cut-text]')?.textContent)).toEqual([
      'WIP on main',
      'WIP on main',
    ]);
    const ages = rows.map((r) => r.querySelector<HTMLElement>('[data-ref-age]'));
    expect(ages.map((a) => a?.textContent?.trim())).toEqual(['2 h', '3 d']);
    expect(ages.every((a) => a?.classList.contains('text-muted'))).toBe(true);
  });
});
