// Parts of the Git tab in a DOM (docs/design/redesign/git.md 2.1, 2.5, 5.4; quality.md 1.2, 1.3): Esc in
// its fields leaves for a defined place, never for the page; a short commit column lets the commit
// block scroll with the files; the pill of several names lists them one a line.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git } from '$lib/git';
import type { Tip } from '$lib/git/api';
import type { RepoState } from '$lib/git/repo.svelte';
import { $, all, cleanup, press, settle, show } from '../ui/dom';
import RowOf from './GraphRow.svelte';
import RefsOf from './RefsColumn.svelte';
import PaneOf from './WorkingPane.svelte';

type View = Component<Record<string, unknown>>;
const GraphRow = RowOf as unknown as View;
const RefsColumn = RefsOf as unknown as View;
const WorkingPane = PaneOf as unknown as View;

let repo: RepoState;

beforeEach(async () => {
  await installDevMocks('ref');
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const found = view ? git.repo(view.id) : undefined;
  if (!found) throw new Error('no atlas');
  repo = found;
  await repo.refresh();
});
afterEach(cleanup);

describe('Esc', () => {
  it('leaves the message for the row of the files Tab comes back to', async () => {
    show(WorkingPane, { projectId: ATLAS, repo, where: 'tab' });
    await settle();
    const rows = all('[data-file-row] button');
    expect(rows.length).toBeGreaterThan(1);
    $('[data-git-message]').focus();
    await press('Escape');
    expect(document.activeElement).toBe(rows[0]);
  });

  it('clears the refs’ filter, then goes back to the list', async () => {
    await repo.needRefs();
    show(RefsColumn, { projectId: ATLAS, repo });
    await settle();
    const field = $('[data-git-refs] input') as HTMLInputElement;
    field.value = 'mai';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.focus();
    await press('Escape');
    expect([field.value, document.activeElement]).toEqual(['', field]);
    await press('Escape');
    expect(document.activeElement?.getAttribute('role')).toBe('listbox');
  });
});

describe('the commit block', () => {
  it('stays at the foot of a tall column and scrolls with the files of a short one', async () => {
    const tall = await measured(800);
    expect(tall.classList.contains('sticky')).toBe(true);
    await cleanup();
    const short = await measured(250);
    expect(short.classList.contains('static')).toBe(true);
  });
});

/** The commit block of a tab's pane `height` high, the block 215 high (the drawn one). */
async function measured(height: number): Promise<HTMLElement> {
  const client = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
  const offset = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.matches('[data-git-pane]') ? height : (client?.get?.call(this) ?? 0);
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.matches('[data-foot]') ? 215 : (offset?.get?.call(this) ?? 0);
    },
  });
  try {
    show(WorkingPane, { projectId: ATLAS, repo, where: 'tab' });
    await settle();
    return $('[data-git-pane="tab"] > [data-foot]');
  } finally {
    if (client) Object.defineProperty(HTMLElement.prototype, 'clientHeight', client);
    if (offset) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offset);
  }
}

describe('a pill of several names', () => {
  const tip = (name: string): Tip => ({
    oid: 'a'.repeat(40),
    kind: 'local',
    name,
    full: `refs/heads/${name}`,
  });
  const row = (tips: readonly Tip[]) => {
    show(GraphRow, {
      id: 'r',
      commit: {
        id: 'a'.repeat(40),
        parents: [],
        author: { name: 'Sam', email: 's@x.example' },
        at: 0,
        subject: 's',
      },
      cells: { lane: 0, pieces: [] },
      lanes: 1,
      tips,
      selected: false,
      onclick: () => {},
    });
    return $('[data-git-row] [data-tip]');
  };

  it('lists them one a line, and the first twelve of many', async () => {
    const two = row([tip('main'), tip('origin/main')]);
    expect([two.dataset.tip, two.hasAttribute('data-tip-lines')]).toEqual(['main\norigin/main', true]);
    await cleanup();
    const many = row(Array.from({ length: 45 }, (_, i) => tip(`feature/${i}`)));
    const lines = many.dataset.tip?.split('\n') ?? [];
    expect([lines.length, lines[0], lines.at(-1)]).toEqual([13, 'feature/0', 'and 33 more']);
  });
});
