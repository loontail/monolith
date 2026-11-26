// DEV ONLY. Git in the dev mocks (the contract of $lib/git/api): every project of the world is one
// repository at its folder, on main with one commit and no changes, answered by the stand-in the
// tests use ($lib/git/fake). The Git area (GT-2) gives the reference world the picture's
// repositories in its own `reference` hook.
//
// Flags: `git-fails` (Git cannot read any project: the Git tab's error state, with Try again);
// `git-none` (no project is a repository until Create repository makes its folder one).

import { useGitApi, type GitApi, type RepoList } from '$lib/git/api';
import { fakeGitApi, ok, refused, REPO_ID, repoList, repoView } from '$lib/git/fake';
import type { MockArea } from './registry';
import type { MockWorld } from './world';

/** The world's Git: one repository a project; `over` answers some commands otherwise (./fileGit.ts). */
export function worldGitApi(world: MockWorld, over: Partial<GitApi> = {}): GitApi {
  // The projects whose folder `git init` made a repository (`git-none`).
  const made = new Set<string>();
  const none = (projectId: string) => world.flags.has('git-none') && !made.has(projectId);
  const list = (projectId: string): RepoList | null => {
    const at = world.projects.findIndex((p) => p.id === projectId);
    const project = world.projects[at];
    if (!project) return null;
    if (none(projectId)) return repoList({ folder: { state: 'none' }, repos: [] });
    const repo = repoView({
      id: (at + 1).toString(16).padStart(16, '0'),
      key: `${project.path.toLowerCase()}\\.git`,
      name: project.name,
      path: project.path,
    });
    return repoList({ repos: [repo] });
  };
  return fakeGitApi({
    gitRepos: (projectId) => {
      if (world.flags.has('git-fails')) return refused('gitFailed', 'git.exe did not start: access denied');
      const repos = list(projectId);
      return repos ? ok(repos) : refused('projectUnknown');
    },
    // A file is in no repository until one was made (the mocks do not tell its project).
    ...(world.flags.has('git-none')
      ? {
          gitLocate: (_root: string, path: string) =>
            made.size === 0
              ? ok({ kind: 'state' as const, folder: { state: 'none' as const } })
              : ok({ kind: 'found' as const, repo: REPO_ID, path }),
        }
      : {}),
    gitInit: (projectId) => {
      made.add(projectId);
      const repos = list(projectId);
      return repos ? ok(repos) : refused('projectUnknown');
    },
    ...over,
  });
}

export const gitMocks: MockArea = {
  flags: {
    'git-fails': 'Git cannot read any project (the Git tab says so, with Try again)',
    'git-none': 'no project is a repository, until Create repository makes its folder one',
  },
  init: (world) => useGitApi(worldGitApi(world)),
};
