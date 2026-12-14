// The Git views' parts in a DOM: the Changes window opens the Git tab of what it shows; the groups of
// the refs and the branch popup draw their rows as they are needed; a long card of files with
// something under it scrolls on its own; the commit pane's head offers nothing over a stash that is
// gone.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git } from '$lib/git';
import { change } from '$lib/git/fake';
import type { RepoState } from '$lib/git/repo.svelte';
import { layout } from '$lib/stores';
import { $, all, cleanup, click, press, settle, show } from '@monolith/design-system/dom';
import MenuOf from './BranchMenu.svelte';
import FilesOf from './FileList.svelte';
import ColumnOf from './CommitColumn.svelte';
import ActionsOf from './panel/ChangesActions.svelte';
import RefsOf from './RefsList.svelte';
import PanelOf from './RefsPanel.svelte';
import PaneOf from './WorkingPane.svelte';

type View = Component<Record<string, unknown>>;
const BranchMenu = MenuOf as unknown as View;
const ChangesActions = ActionsOf as unknown as View;
const CommitColumn = ColumnOf as unknown as View;
const FileList = FilesOf as unknown as View;
const RefsList = RefsOf as unknown as View;
const RefsPanel = PanelOf as unknown as View;
const WorkingPane = PaneOf as unknown as View;

/** The reference's atlas, under the mocks' `flags`. */
async function atlas(flags = 'ref'): Promise<RepoState> {
  await installDevMocks(flags);
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const repo = view ? git.repo(view.id) : undefined;
  if (!repo) throw new Error('no atlas');
  await repo.refresh();
  return repo;
}

afterEach(cleanup);

describe('the Changes window’s header', () => {
  it('opens the Git tab of the project, at the checkout the window shows', async () => {
    const repo = await atlas();
    show(ChangesActions, { context: { projectId: ATLAS, chat: null, session: null } });
    await settle();
    const button = $('[data-git-panel-open]');
    expect(button.getAttribute('aria-label')).toBe('Open atlas in Git');
    // A square with an arrow out of it: it opens somewhere else.
    expect(button.querySelector('svg.lucide-square-arrow-out-up-right')).not.toBeNull();
    await click(button);
    await settle();
    expect([layout.active.kind, layout.active.projectId]).toEqual(['git', ATLAS]);
    expect(git.view(ATLAS, 'tab')?.id).toBe(repo.id);
  });

  it('is not there without a project', async () => {
    await atlas();
    show(ChangesActions, { context: { projectId: null, chat: null, session: null } });
    await settle();
    expect(document.querySelector('[data-git-panel-open], [data-git-panel-more]')).toBeNull();
  });
});

describe('the groups of the refs', () => {
  const drawn = (group: string) => all(`[data-ref-rows="${group}"] [data-ref-row]`).length;

  async function many(view: View = RefsList): Promise<RepoState> {
    const repo = await atlas('ref,git-refs-many');
    await repo.needRefs();
    show(view, { projectId: ATLAS, repo, ondone: () => {} });
    await settle();
    return repo;
  }

  it('draw their first rows, and no row asks to show all', async () => {
    await many();
    expect([drawn('local'), drawn('remote'), drawn('tags')]).toEqual([40, 40, 40]);
    expect(drawn('stashes')).toBe(1);
    // All tags are not drawn yet: what the core did not list is said under the last one.
    expect(document.body.textContent).not.toContain('More tags are not listed');
  });

  it('draw the row the keys go to, and what the filter leaves from its first rows again', async () => {
    await many(RefsPanel);
    await click('[data-git-refs-group="tags"]');
    const list = $('[data-git-refs] [role="listbox"]');
    list.focus();
    await press('End');
    expect(drawn('tags')).toBe(401);
    const at = list.getAttribute('aria-activedescendant') ?? '';
    expect(document.getElementById(at)?.dataset.refRow).toBe('tag v0.3.399');
    expect(document.body.textContent).toContain('More tags are not listed');
    const field = $('[data-git-refs-head] input') as HTMLInputElement;
    // 111 tags have it, the one the keys were at not: what is typed shows every group's matches.
    field.value = 'v0.3.1';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(drawn('tags')).toBe(40);
  });
});

describe('a card of files', () => {
  const capped = (group: string) =>
    document.querySelector(`[data-git-files="${group}"] [data-git-capped]`) !== null;

  it('of the pane scrolls on its own, sharing the room over the commit block with the others', async () => {
    const repo = await atlas();
    show(WorkingPane, { projectId: ATLAS, repo, where: 'tab' });
    await settle();
    expect([capped('Changes'), capped('Staged')]).toEqual([true, true]);
    await cleanup();
    show(FileList, {
      label: 'Files',
      entries: [change('src/a.rs')],
      selected: () => false,
      onopen: () => {},
    });
    await settle();
    expect(capped('Files')).toBe(false);
  });
});

describe('the branch popup', () => {
  /** What the popup draws, by group. */
  const drawn = () => ({
    local: all('[data-git-branches] [data-pick-row][data-value^="local "]').length,
    remote: all('[data-git-branches] [data-pick-row][data-value^="remote "]').length,
  });
  /** The end of what is drawn comes into sight, as a scroll to it brings it. */
  let near: () => void = () => {};

  afterEach(() => vi.unstubAllGlobals());

  it('draws its first rows, more as its end comes near, every branch at last', async () => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private readonly seen: IntersectionObserverCallback) {}
        observe() {
          near = () => this.seen([{ isIntersecting: true } as IntersectionObserverEntry], this as never);
        }
        disconnect() {}
      },
    );
    const repo = await atlas('ref,git-refs-many');
    await repo.needRefs();
    const locals = repo.refs?.locals.length ?? 0;
    // The remotes' group has what is not here too.
    const here = new Set(repo.refs?.locals.map((b) => b.name));
    const remotes =
      repo.refs?.remotes.reduce(
        (n, group) => n + group.branches.filter((b) => !here.has(b.name)).length,
        0,
      ) ?? 0;
    show(BranchMenu, { repo, mode: 'switch', open: true, onpick: () => {} });
    await settle();
    // The branches checked out last first, HEAD's among them, then the first rows of the rest.
    const recent = all('[data-git-branches] [role="group"][aria-labelledby]')[0];
    expect(recent?.textContent).toContain('Recent');
    expect(
      [...(recent?.querySelectorAll<HTMLElement>('[data-pick-row]') ?? [])].map((r) => r.dataset.value),
    ).toEqual(['local main', 'local task/usage-ring', 'local task/git-hunks', 'local task/portability']);
    expect(drawn()).toEqual({ local: 4 + 40, remote: 0 });
    for (let i = 0; i < 20 && document.querySelector('[data-git-branches-more]'); i++) {
      near();
      await settle();
    }
    // Every one of them, past the 300 the list had at most before.
    expect(drawn()).toEqual({ local: locals, remote: remotes });
    expect(locals + remotes).toBeGreaterThan(300);
    expect(all('[data-git-branches-more]')).toHaveLength(0);
  });

  it('has the menu of each branch at its ›, by → and the menu key; a pick in it closes the list', async () => {
    const repo = await atlas();
    await repo.needRefs();
    onTestFinished(() => {
      repo.focus = null;
    });
    show(BranchMenu, { repo, mode: 'switch', projectId: ATLAS, open: true, onpick: () => {} });
    await settle();
    // The + of what can be made beside the field.
    expect(document.querySelector('[data-git-branches] [data-git-refs-create]')).not.toBeNull();
    const rows = all('[data-git-branches] [data-pick-row]');
    const more = rows[1]?.querySelector<HTMLElement>('[data-git-branch-more]');
    if (!more) throw new Error('no ›');
    // It answers the press, as a control does, out of the list's names.
    expect([more.hasAttribute('data-press'), more.classList.contains('down:veil-pressed')]).toEqual([
      true,
      true,
    ]);
    expect(more.getAttribute('aria-hidden')).toBe('true');
    more.click();
    await settle();
    const items = () =>
      all('[data-overlay="menu"] [role^="menuitem"]').map((i) => i.textContent?.trim() ?? '');
    // The branch's own menu, as the refs have it: not the one HEAD's has.
    expect(items().some((item) => item.startsWith('Check out'))).toBe(true);
    // A click on › picks nothing: the list stays.
    expect(document.querySelector('[data-git-branches]')).not.toBeNull();
    await press('Escape');
    // The keys: → at the end of what is typed opens the menu of the row they are at.
    const field = $('[data-git-branches] input') as HTMLInputElement;
    field.focus();
    await press('ArrowRight');
    await vi.waitFor(() => expect(items()).toContain('Solo'));
    const solo = all('[data-overlay="menu"] [role^="menuitem"]').find(
      (i) => i.textContent?.trim() === 'Solo',
    );
    if (!solo) throw new Error('no Solo');
    await click(solo);
    await vi.waitFor(() => expect(document.querySelector('[data-git-branches]')).toBeNull());
    expect(repo.focus).toEqual({ mode: 'solo', names: ['local main'] });
  });

  it('closes on a pick in a submenu of the branch’s menu, whose panel stands apart', async () => {
    const repo = await atlas();
    await repo.needRefs();
    show(BranchMenu, { repo, mode: 'switch', projectId: ATLAS, open: true, onpick: () => {} });
    await settle();
    const rows = all('[data-git-branches] [data-pick-row]');
    const other = rows.find((r) => !r.querySelector('svg.lucide-check'));
    const more = other?.querySelector<HTMLElement>('[data-git-branch-more]');
    if (!more) throw new Error('no ›');
    more.click();
    await settle();
    const reset = all('[data-overlay="menu"] [role="menuitem"][aria-haspopup]').find((i) =>
      i.textContent?.trim().startsWith('Reset'),
    );
    if (!reset) throw new Error('no Reset');
    reset.focus();
    await press('ArrowRight');
    const soft = await vi.waitFor(() => {
      const row = all('[data-overlay="menu"] [role="menuitem"]').find((i) =>
        i.textContent?.trim().startsWith('Soft'),
      );
      if (!row) throw new Error('no Soft');
      return row;
    });
    await click(soft);
    await vi.waitFor(() => expect(document.querySelector('[data-git-branches]')).toBeNull());
  });
});

describe('the commit pane’s head with nothing to do', () => {
  const title = () => $('[data-git-column-head] [data-cut-text]').textContent?.trim();

  it('has no head over the uncommitted changes: they are the Changes panel’s', async () => {
    const repo = await atlas('ref,git-clean');
    show(CommitColumn, { projectId: ATLAS, repo });
    repo.select({ kind: 'work' });
    await settle();
    expect(document.querySelector('[data-git-column-head], [data-git-column-more]')).toBeNull();
  });

  it('has no actions over a stash that is gone, and says so', async () => {
    const repo = await atlas();
    await repo.needRefs();
    show(CommitColumn, { projectId: ATLAS, repo });
    repo.select({ kind: 'stash', oid: 'f'.repeat(40) });
    await vi.waitFor(() => expect(title()).toBe('Stash'));
    expect(all('[data-git-column-head] button')).toHaveLength(0);
    expect($('[data-git-column]').textContent).toContain('This stash is no longer here');
  });
});
