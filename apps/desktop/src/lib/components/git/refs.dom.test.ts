// The refs of a checkout in a DOM (the Git head's Filters popover's list): each group under its
// heading, apart by air, how many it holds beside its name ("401+" where git lists no more tags),
// none beside a group that holds only a row of how it stands (Add a remote, the pull requests
// loading); every group's rows in the popover's one scroller; a row's anatomy: the column at its
// start that says how it stands or what it is, its name, what is typed bold in it.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { DAY } from '$lib/age';
import { git, gitDialogs } from '$lib/git';
import type { RepoState } from '$lib/git/repo.svelte';
import { $, all, cleanup, settle, show } from '@monolith/design-system/dom';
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
  it('are groups under their headings, apart by air, each with how many it holds beside its name', async () => {
    const repo = await refsOf('ref');
    expect(all('[data-ref-line]')).toHaveLength(0);
    expect(count('local')).toBe(String(repo.refs?.locals.length));
    expect(count('remote')).toBe(String(repo.refs?.remotes.flatMap((r) => r.branches).length));
    expect(count('tags')).toBe(String(repo.refs?.tags.length));
    // A menu's words over a group: quiet, the count after the name.
    const head = $('[data-ref-head="local"]');
    expect(head.className).toContain('text-muted');
    expect(head.querySelector('[data-ref-count]')?.previousElementSibling?.textContent).toBe('Local');
  });

  it('says how many tags with a "+" where git lists no more of them; no group scrolls on its own', async () => {
    const repo = await refsOf('ref,git-refs-many');
    expect(count('tags')).toBe(`${repo.refs?.tags.length}+`);
    expect(all('[data-ref-rows]').some((rows) => rows.className.includes('overflow'))).toBe(false);
    expect(all('[data-git-refs] [data-menu-scroll]')).toHaveLength(1);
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

describe('a row', () => {
  const lead = (key: string) => $(`[data-ref-row="${key}"] [data-ref-lead]`).dataset.refLead;

  it('starts with how it stands, else what it is: the branch checked out a check, one in Solo its mark, a hidden one the shut eye', async () => {
    const repo = await refsOf('ref');
    onTestFinished(() => {
      repo.focus = null;
    });
    expect([lead('local main'), lead('local task/git-hunks'), lead('remote origin/main')]).toEqual([
      'current',
      'local',
      'remote',
    ]);
    expect(lead(`tag ${repo.refs?.tags[0]?.name}`)).toBe('tag');
    repo.focus = { mode: 'solo', names: ['local task/git-hunks'] };
    await settle();
    expect(lead('local task/git-hunks')).toBe('solo');
    // The branches the graph leaves out are faint; the one in Solo in ink.
    expect($('[data-ref-row="local task/portability"]').hasAttribute('data-ref-out')).toBe(true);
    expect($('[data-ref-row="local task/portability"]').className).toContain('text-faint');
    expect($('[data-ref-row="local task/git-hunks"]').className).toContain('text-fg');
    repo.focus = { mode: 'hide', names: ['local task/git-hunks'] };
    await settle();
    expect(lead('local task/git-hunks')).toBe('hide');
    expect($('[data-ref-row="local task/git-hunks"]').className).toContain('text-faint');
    expect(all('[data-ref-out]')).toHaveLength(0);
    // Its Show switch says the eye is shut.
    expect($('[data-ref-row="local task/git-hunks"] [data-ref-switch="hide"]').hasAttribute('data-on')).toBe(
      true,
    );
  });

  it('is selected on the selected ground, flat, as a pick list’s', async () => {
    const repo = await refsOf('ref');
    const row = $('[data-ref-row="local task/git-hunks"]');
    row.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' }),
    );
    await settle();
    expect(repo.ref).toBe('local task/git-hunks');
    expect(row.className).toContain('bg-selected');
    expect(row.className).not.toContain('row-chosen');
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
