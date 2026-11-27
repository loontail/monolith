// What loads at its first use (lib/startLoad.test.ts) and then could not be loaded: the Git tab's
// Diff, Blame and conflict views and the terminal panel say so where they would stand, and Try again
// asks for their code again (quality.md 1.2: every panel has its error state).

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const late = vi.hoisted(() => {
  /** The chunks that cannot be loaded now. */
  const broken = new Set<string>();
  return {
    broken,
    load: async <T>(name: string, original: () => Promise<T>): Promise<T> => {
      if (broken.has(name)) throw new TypeError('Failed to fetch dynamically imported module');
      return original();
    },
  };
});
vi.mock('$lib/components/git/DiffView.svelte', (original) => late.load('diff', original));
vi.mock('$lib/components/git/BlameView.svelte', (original) => late.load('blame', original));
vi.mock('$lib/components/git/ConflictView.svelte', (original) => late.load('conflict', original));
vi.mock('$lib/components/terminal/TerminalPanel.svelte', (original) => late.load('terminal', original));

import { $, all, cleanup, click, settle, show } from '$lib/components/ui/dom';
import CentreOf from '$lib/components/git/CentreFile.svelte';
import TerminalPlace from '$lib/components/shell/TerminalPlace.svelte';
import { git } from '$lib/git';
import { gitBindings, useGitApi, type DiffSource } from '$lib/git/api';
import { fakeGitApi, fileDiff, ok, REPO_ID, repoDetail, repoList } from '$lib/git/fake';
import { layout } from '$lib/stores';
import { shellPanel } from '$lib/terminal';
import { shellPort, useShellPort } from '$lib/terminal/shells';

const CentreFile = CentreOf as unknown as Component<Record<string, unknown>>;
const tryAgain = () => all('button').find((b) => b.textContent?.trim() === 'Try again');

let project = 0;
beforeEach(() => late.broken.clear());
afterEach(async () => {
  await cleanup();
  useGitApi(gitBindings);
});

describe('a view of the Git tab whose code could not be loaded', () => {
  async function centre(source: DiffSource, mode?: 'blame'): Promise<void> {
    useGitApi(
      fakeGitApi({
        gitRepos: () => ok(repoList()),
        gitRepo: () => ok(repoDetail()),
        gitDiff: () => ok(fileDiff({ path: source.path, what: 'text', hunks: [] })),
      }),
    );
    await git.ensure(`late-${++project}`);
    const repo = git.repo(REPO_ID);
    if (!repo) throw new Error('no repository');
    repo.open(source, mode);
    show(CentreFile, { projectId: `late-${project}`, repo, centre: repo.centre, onclose: () => {} });
    await settle();
  }

  it.each([
    ['diff', { kind: 'unstaged', path: 'session.rs', from: null }, undefined, '[data-git-diff]'],
    ['blame', { kind: 'unstaged', path: 'session.rs', from: null }, 'blame', '[data-git-blame]'],
    ['conflict', { kind: 'conflict', path: 'session.rs' }, undefined, '[data-git-conflict]'],
  ] as const)('says so for %s, and Try again shows it', async (name, source, mode, view) => {
    late.broken.add(name);
    await centre(source as DiffSource, mode);
    expect($('[data-git-view-failed] [role="alert"]').textContent).toContain(
      'This view could not be loaded.',
    );
    expect(document.querySelector(view)).toBeNull();
    late.broken.delete(name);
    const again = tryAgain();
    if (!again) throw new Error('no Try again');
    await click(again);
    await vi.waitFor(() => expect(document.querySelector(view)).not.toBeNull());
    expect(document.querySelector('[data-git-view-failed]')).toBeNull();
  });
});

describe('the terminal panel whose code could not be loaded', () => {
  const before = shellPort();
  afterEach(() => {
    for (const tab of [...shellPanel.tabs]) shellPanel.close(tab.id);
    layout.setTerminal(false);
    useShellPort(before);
  });

  it('says so in its place, and Try again shows the panel', async () => {
    useShellPort({
      available: true,
      detect: async () => ({ status: 'ok', data: { shells: [], default: null } }),
      list: async () => ({ status: 'ok', data: [] }),
      open: () => new Promise(() => {}),
      attach: () => new Promise(() => {}),
      start: () => new Promise(() => {}),
    });
    late.broken.add('terminal');
    show(TerminalPlace, { centre: 700 });
    layout.setTerminal(true);
    await settle();
    expect($('[data-terminal-failed]').textContent).toContain('The terminal could not be loaded.');
    expect(document.querySelector('[data-terminal-panel]')).toBeNull();
    late.broken.delete('terminal');
    const again = tryAgain();
    if (!again) throw new Error('no Try again');
    await click(again);
    await vi.waitFor(() => expect(document.querySelector('[data-terminal-panel]')).not.toBeNull());
    expect(document.querySelector('[data-terminal-failed]')).toBeNull();
  });
});
