// The lists of a checkout's changes share the room over the commit block, laid out as a browser
// would: where they fit each is as high as what it holds; where they do not, the edge between Not
// staged and Staged moves a row a key, is kept as a share of their room and put back by a double
// click; the message grows only while the lists keep a row each in sight; the box keeps their heads.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, press, settle, show } from '@monolith/design-system/dom';
import { git } from '$lib/git';
import { gitBindings, useGitApi, type ChangeEntry } from '$lib/git/api';
import { change, fakeGitApi, ok, REPO_ID, repoBrief, repoDetail, repoList } from '$lib/git/fake';
import { shareOf } from '$lib/git/listRoom';
import { layout } from '$lib/stores';
import { PANES } from '$lib/stores/layout.svelte';
import { MESSAGE as MESSAGE_PX } from './CommitBlock.svelte';
import { FILE_ROW } from './FileList.svelte';
import PaneOf from './WorkingPane.svelte';

const WorkingPane = PaneOf as unknown as Component<Record<string, unknown>>;

/** A list's head and padding, as a section draws them; 13 px between two lists. */
const HEAD = 36;
const BETWEEN = 13;
const MESSAGE = MESSAGE_PX.min;

const many = (n: number, group: ChangeEntry['group'], from = 0): ChangeEntry[] =>
  Array.from({ length: n }, (_, i) => change(`src/${group}_${from + i}.rs`, { group }));

/**
 * Lays the pane out: the lists' box `box` px high, each list as high as the pane sets it (else all it
 * holds) and its rows' scroller that less its head, the message `MESSAGE` high.
 */
function laidOut(box: number): void {
  const rect = (top: number, height: number) =>
    ({ x: 0, y: top, top, left: 0, right: 380, bottom: top + height, width: 380, height }) as DOMRect;
  const high = (section: Element) =>
    parseFloat((section as HTMLElement).style.height) ||
    HEAD + section.querySelectorAll('[data-file-row]').length * FILE_ROW;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('[data-git-lists]')) return rect(0, box);
    if (this.matches('[data-git-files]')) {
      let top = 0;
      for (const section of this.parentElement?.querySelectorAll(':scope > [data-git-files]') ?? []) {
        if (section === this) return rect(top, high(section));
        top += high(section) + BETWEEN;
      }
    }
    if (this.matches('[data-git-capped]')) {
      const section = this.closest('[data-git-files]');
      return rect(0, section ? high(section) - HEAD : 0);
    }
    if (this.matches('textarea[data-git-message]')) return rect(0, MESSAGE);
    return rect(0, 0);
  });
}

async function pane(files: ChangeEntry[], box: number): Promise<void> {
  const detail = repoDetail({ files, brief: repoBrief({ changed: true }) });
  useGitApi(
    fakeGitApi({
      gitRepos: () => ok(repoList()),
      gitRepo: () => ok(detail),
    }),
  );
  const projectId = `lists-${Math.random()}`;
  await git.ensure(projectId);
  const repo = git.repo(REPO_ID);
  if (!repo) throw new Error('no repository');
  repo.take(detail);
  repo.draft = '';
  laidOut(box);
  show(WorkingPane, { projectId, repo, where: 'panel' });
  await settle();
}

/** Each list's name and its height, as the pane set it. */
const heights = () => all('[data-git-files]').map((s) => [s.dataset.gitFiles, s.style.height]);
const edge = () => document.querySelector<HTMLElement>('[data-git-lists-edge]');
const rows = (n: number) => `${HEAD + n * FILE_ROW}px`;

beforeEach(() => layout.setPaneWidth('changesSplit', null, false));

afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
  useGitApi(gitBindings);
  layout.setPaneWidth('changesSplit', null, false);
});

describe('the lists of the changes', () => {
  it('are each as high as what they hold where they fit, with no edge to move', async () => {
    await pane([...many(3, 'unstaged'), ...many(1, 'staged')], 476);
    expect(heights()).toEqual([
      ['Changes', rows(3)],
      ['Staged', rows(1)],
    ]);
    expect(edge()).toBeNull();
    // The box keeps their heads, and the message grows as far as it does by itself.
    expect($('[data-git-lists]').style.minHeight).toBe(`${2 * HEAD + BETWEEN}px`);
    expect($('textarea[data-git-message]').style.maxHeight).toBe(`${MESSAGE_PX.max}px`);
  });

  it('share the room at the edge between Not staged and Staged, which the keys move a row at a time', async () => {
    // 349 not staged over 5 staged, as in the review: all of Staged, the rest Not staged's.
    await pane([...many(349, 'unstaged'), ...many(5, 'staged')], 476);
    const room = 476 - BETWEEN;
    expect(heights()).toEqual([
      ['Changes', rows(5)],
      ['Staged', rows(5)],
    ]);
    const at = edge();
    if (!at) throw new Error('no edge');
    expect(at.getAttribute('role')).toBe('separator');
    expect(at.getAttribute('aria-label')).toBe('Height of Not staged');
    expect(at.getAttribute('aria-orientation')).toBe('horizontal');
    expect([
      at.getAttribute('aria-valuenow'),
      at.getAttribute('aria-valuemin'),
      at.getAttribute('aria-valuemax'),
    ]).toEqual([String(HEAD + 5 * FILE_ROW), String(HEAD + 5 * FILE_ROW), String(HEAD + 8 * FILE_ROW)]);
    expect(at.tabIndex).toBe(0);

    at.focus();
    await press('ArrowDown');
    expect(layout.paneWidth('changesSplit')).toBe(shareOf(HEAD + 6 * FILE_ROW, room));
    expect(heights()).toEqual([
      ['Changes', rows(6)],
      ['Staged', rows(4)],
    ]);
    await press('End');
    expect(heights()).toEqual([
      ['Changes', rows(8)],
      ['Staged', rows(2)],
    ]);
    // Up from where Staged shows all of its rows it has nothing to gain: the edge stops there.
    await press('Home');
    expect(heights()).toEqual([
      ['Changes', rows(5)],
      ['Staged', rows(5)],
    ]);
    await press('End');
    at.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await settle();
    expect(layout.paneWidth('changesSplit')).toBeNull();
    expect(heights()).toEqual([
      ['Changes', rows(5)],
      ['Staged', rows(5)],
    ]);
  });

  it('stand where the edge was left, for every checkout', async () => {
    layout.setPaneWidth('changesSplit', PANES.changesSplit.min, false);
    await pane([...many(300, 'unstaged'), ...many(200, 'staged')], 476);
    // As little of Not staged as it keeps: two rows, Staged the whole rows left.
    expect(heights()).toEqual([
      ['Changes', rows(2)],
      ['Staged', rows(8)],
    ]);
  });

  it('let the message grow only while each keeps a row in sight', async () => {
    // A short pane: the box and the message have 100 + 68 px together; the heads and a row of each
    // take 161 of them.
    await pane([...many(40, 'unstaged'), ...many(5, 'staged')], 100);
    expect($('textarea[data-git-message]').style.maxHeight).toBe(`${MESSAGE}px`);
    await cleanup();
    await pane([...many(40, 'unstaged'), ...many(5, 'staged')], 250);
    expect($('textarea[data-git-message]').style.maxHeight).toBe(
      `${250 + MESSAGE - (2 * HEAD + BETWEEN + 2 * FILE_ROW)}px`,
    );
  });

  it('give the conflicts what they hold up to a third of the room, the edge between the other two', async () => {
    const conflicts = many(3, 'conflict').map((e) => ({
      ...e,
      letter: '!',
      conflict: 'bothChanged' as const,
    }));
    await pane([...conflicts, ...many(100, 'unstaged'), ...many(100, 'staged')], 800);
    expect(heights()[0]).toEqual(['Conflicts', rows(3)]);
    expect(edge()?.getAttribute('aria-label')).toBe('Height of Not staged');
  });
});
