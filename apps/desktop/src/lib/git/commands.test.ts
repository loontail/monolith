// Git's commands in Search: Commit commits at once when it can; else it opens the Changes window
// with its message box, where the user is when that window shows the checkout, else beside Git.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TabRef } from '$lib/layout/strip';
import { app, layout, ui } from '$lib/stores';
import { chat, project } from '$lib/testing';
import { gitBindings, useGitApi, type GitOp, type OpResult, type RepoDetail } from './api';
import { GIT_COMMANDS } from './commands';
import { change, fakeGitApi, ok, REPO_ID, repoDetail, repoList, repoView } from './fake';
import { git } from './index';
import { gitUi } from './ui.svelte';

const P = 'p-commands';
const TREE = repoView({
  id: 'wt',
  key: 'c:\\src\\atlas-wt\\.git',
  name: 'atlas-wt',
  path: 'C:\\src\\atlas-wt',
  kind: 'worktree',
  worktree: { origin: 'monolith', worktreeId: 'w1', chats: [], locked: false },
});
const DETAIL: RepoDetail = repoDetail({
  files: [change('src/a.rs'), change('README.md', { group: 'staged' })],
});

let ops: GitOp[] = [];
const commit = GIT_COMMANDS.find((c) => c.id === 'git-commit');

/** The project with its repository and a worktree, and a chat of it (in the worktree: `worktree`). */
async function open(worktree = false): Promise<void> {
  ops = [];
  useGitApi(
    fakeGitApi({
      gitRepos: () => ok(repoList({ repos: [repoView(), TREE] })),
      gitRepo: () => ok(DETAIL),
      gitOp: (_repo, op) => {
        ops.push(op);
        return ok<OpResult>({ kind: 'done', detail: DETAIL, refsMoved: false, note: null });
      },
    }),
  );
  app.projects = [project(P, 'atlas')];
  app.sessions = [chat('c1', P, worktree ? { worktreeId: 'w1' } : {})];
  ui.openChat('c1', P);
  await git.rescan(P);
  for (const id of [REPO_ID, 'wt']) git.repo(id)?.take(DETAIL);
  const repo = git.repo(REPO_ID);
  if (repo) repo.draft = '';
}

beforeEach(() => {
  gitUi.message = null;
});
afterEach(() => {
  layout.closePanel();
  layout.forceClose(layout.tabs.map((t: TabRef) => t.id));
  if (layout.chatId) layout.dropChat(layout.chatId);
  app.projects = [];
  app.sessions = [];
  gitUi.message = null;
  useGitApi(gitBindings);
});

describe('Commit', () => {
  it('commits at once with a message and something staged', async () => {
    await open();
    const repo = git.repo(REPO_ID);
    if (!repo) throw new Error('no repository');
    repo.draft = 'Update the README';
    expect(commit?.shown()).toBe(true);
    commit?.run();
    await new Promise((done) => setTimeout(done, 0));
    expect(ops.map((op) => op.op)).toEqual(['commit']);
    expect(layout.active.kind).toBe('chat');
  });

  it('else opens the Changes window where the user is, which shows that checkout, at its message', async () => {
    await open();
    expect(layout.panelShown).toBeNull();
    commit?.run();
    expect(ops).toEqual([]);
    expect([layout.active.kind, layout.panelShown, gitUi.message]).toEqual(['chat', 'changes', REPO_ID]);
  });

  it('else, where the window shows another checkout (a chat’s worktree), opens it beside Git', async () => {
    await open(true);
    expect(git.view(P, 'panel', app.chat('c1'))?.id).toBe('wt');
    commit?.run();
    expect(git.view(P, 'tab')?.id).toBe(REPO_ID);
    expect([layout.panelShown, gitUi.message]).toEqual(['changes', REPO_ID]);
  });
});
