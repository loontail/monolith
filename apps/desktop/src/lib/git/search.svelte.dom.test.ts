// Search and Git (docs/design/redesign/git.md 5.1): opening Search reads the project in view, so the
// commands that apply to it can be listed although no Git view has shown it yet; closing it ends that.

import { flushSync } from 'svelte';
import { describe, expect, it } from 'vitest';
import { fakeGitApi, ok, REPO_ID, repoDetail, repoList } from './fake';
import { GitOps } from './ops.svelte';
import { GitProjects } from './projects.svelte';
import { followSearch } from './search.svelte';
import { GitStorage } from './storage';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Git while Search is open', () => {
  it('watches the project in view and reads its checkout, and lets go when Search closes', async () => {
    const calls: string[] = [];
    const api = fakeGitApi({
      gitWatch: () => {
        calls.push('watch');
        return ok(7);
      },
      gitUnwatch: () => {
        calls.push('unwatch');
        return ok(null);
      },
      gitRepos: () => {
        calls.push('list');
        return ok(repoList());
      },
      gitRepo: (_id, level) => {
        calls.push(`read ${level}`);
        return ok(repoDetail());
      },
    });
    const storage = new GitStorage({ getItem: () => null, setItem: () => {} });
    const git = new GitProjects({ api, ops: new GitOps({ api }), storage });
    let open = $state<string | null>(null);
    const stop = followSearch(git, () => open);
    flushSync();
    await settle();
    expect(calls).toEqual([]);
    open = 'p1';
    flushSync();
    for (let i = 0; i < 4; i++) await settle();
    flushSync();
    await settle();
    expect(calls).toEqual(['watch', 'list', 'read full']);
    expect(git.shown('p1', 'tab')?.id).toBe(REPO_ID);
    expect(git.shown('p1', 'tab')?.detail).not.toBeNull();
    open = null;
    flushSync();
    expect(calls.at(-1)).toBe('unwatch');
    stop();
  });
});
