// DEV ONLY. Git in the dev mocks (the contract of $lib/git/api): every project of the world is one
// repository at its folder, on main with one commit and no changes, answered by the stand-in the
// tests use ($lib/git/fake). The Git area (GT-2) gives the reference world the picture's
// repositories in its own `reference` hook.
//
// Flags: `git-fails` (Git cannot read any project: the Git tab's error state, with Try again).

import { useGitApi, type GitApi } from '$lib/git/api';
import { fakeGitApi, ok, refused, repoList, repoView } from '$lib/git/fake';
import type { MockArea } from './registry';
import type { MockWorld } from './world';

/** The world's Git: one repository a project; `over` answers some commands otherwise (./fileGit.ts). */
export function worldGitApi(world: MockWorld, over: Partial<GitApi> = {}): GitApi {
  return fakeGitApi({
    gitRepos: (projectId) => {
      if (world.flags.has('git-fails')) return refused('gitFailed', 'git.exe did not start: access denied');
      const at = world.projects.findIndex((p) => p.id === projectId);
      const project = world.projects[at];
      if (!project) return refused('projectUnknown');
      const repo = repoView({
        id: (at + 1).toString(16).padStart(16, '0'),
        key: `${project.path.toLowerCase()}\\.git`,
        name: project.name,
        path: project.path,
      });
      return ok(repoList({ repos: [repo] }));
    },
    ...over,
  });
}

export const gitMocks: MockArea = {
  flags: {
    'git-fails': 'Git cannot read any project (the Git tab says so, with Try again)',
  },
  init: (world) => useGitApi(worldGitApi(world)),
};
