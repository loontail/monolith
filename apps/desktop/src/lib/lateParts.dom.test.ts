// What loads at its first use (lib/startLoad.test.ts) and then could not be loaded: the Git tab's
// Diff and conflict views, a file's Blame and the terminal panel say so where they would stand, and
// Try again asks for their code again: every panel has its error state.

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
vi.mock('$lib/components/git/ConflictView.svelte', (original) => late.load('conflict', original));
vi.mock('$lib/components/terminal/TerminalPanel.svelte', (original) => late.load('terminal', original));
vi.mock('$lib/components/file/FileBlame.svelte', (original) => late.load('blame', original));

import { $, all, cleanup, click, settle, show } from '$lib/components/ui/dom';
import FileOf from '$lib/components/file/FileTab.svelte';
import CentreOf from '$lib/components/git/CentreFile.svelte';
import TerminalPlace from '$lib/components/shell/TerminalPlace.svelte';
import { git } from '$lib/git';
import { gitBindings, useGitApi, type DiffSource } from '$lib/git/api';
import { fakeGitApi, fileDiff, ok, REPO_ID, repoDetail, repoList } from '$lib/git/fake';
import type { RootInfo, TextMeta } from '$lib/ipc/bindings';
import { targetId, type TabRef } from '$lib/layout/strip';
import { app, layout } from '$lib/stores';
import { shellPanel } from '$lib/terminal';
import { shellPort, useShellPort } from '$lib/terminal/shells';
import { project as testProject } from '$lib/testing';
import { openedTextBody, useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { loadDoc } from '$lib/workspace/editor/buffer';
import { files } from '$lib/workspace/files';
import type { FileDoc } from '$lib/workspace/store.svelte';

const CentreFile = CentreOf as unknown as Component<Record<string, unknown>>;
const FileTab = FileOf as unknown as Component<Record<string, unknown>>;
const tryAgain = () => all('button').find((b) => b.textContent?.trim() === 'Try again');

let project = 0;
beforeEach(() => late.broken.clear());
afterEach(async () => {
  await cleanup();
  useGitApi(gitBindings);
});

describe('a view of the Git tab whose code could not be loaded', () => {
  async function centre(source: DiffSource, mode?: 'history'): Promise<void> {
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

describe('a file’s Blame whose code could not be loaded', () => {
  const ROOT = { id: 'r1', kind: 'project', name: 'p1', path: 'C:\\src\\p1', readOnly: false } as RootInfo;
  afterEach(() => {
    layout.forceClose(layout.tabs.map((t) => t.id));
    app.projects = [];
    useWorkspace(workspaceBindings);
  });

  it('says so over the text, which stays, and Try again brings its lines', async () => {
    const answer = <T>(data: T) => ({ status: 'ok' as const, data }) as never;
    const version = { size: 4, mtimeMs: 1, tag: 't1', sha256: null };
    const meta: TextMeta = {
      encoding: 'UTF-8',
      source: 'utf8',
      bom: false,
      eol: 'lf',
      finalNewline: true,
      lossy: false,
    };
    useWorkspace({
      ...workspaceBindings,
      wsRoots: async () => answer([ROOT]),
      fsStat: async (_root, paths) =>
        answer(paths.map(() => ({ stat: { isDir: false, size: 4, version }, error: null }))),
      fsOpenText: async () => answer(openedTextBody({ text: 'one\n', meta, version, access: 'writable' })),
      watchRoot: async () => 1,
      wsUnwatch: async () => answer(null),
      externalApps: async () => answer([]),
      defaultAppAllowed: async (names) => answer(names.map(() => true)),
    } as WorkspaceApi);
    // No repository holds it: Blame says so over the text once its code is there.
    useGitApi(
      fakeGitApi({ gitLocate: () => ok({ kind: 'state' as const, folder: { state: 'none' as const } }) }),
    );
    app.projects = [testProject('p1', 'atlas')];
    const target = { scope: { kind: 'project' as const, id: 'p1' }, base: ROOT.path, path: 'src/a.rs' };
    const id = targetId('file', target);
    layout.open({ id, kind: 'file', title: 'a.rs', target, mode: 'blame' }, { keep: true });
    const tab = layout.tabs.find((t) => t.id === id) as TabRef;
    await loadDoc(files.open(tab) as FileDoc, files);
    late.broken.add('blame');
    show(FileTab, { tab, visible: true });
    await vi.waitFor(() => expect(document.querySelector('[data-file-blame-failed]')).not.toBeNull(), {
      timeout: 10_000,
    });
    expect($('[data-file-blame-failed]').textContent).toContain('This view could not be loaded.');
    expect(document.querySelector('[data-code-editor] .cm-content')?.textContent).toContain('one');
    late.broken.delete('blame');
    const again = tryAgain();
    if (!again) throw new Error('no Try again');
    await click(again);
    await vi.waitFor(() => expect(document.querySelector('[data-file-blame-strip]')).not.toBeNull(), {
      timeout: 10_000,
    });
    expect(document.querySelector('[data-file-blame-failed]')).toBeNull();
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
