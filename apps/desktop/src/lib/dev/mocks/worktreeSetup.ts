// DEV ONLY. What a project gives its new worktrees, in the dev mocks (Settings › Projects, the card
// "New worktree"; docs/design/redesign/git-profiles.md 2.5): the pictures' atlas copies `.env` and
// runs `pnpm install`. The patterns live in memory with a version that every save moves on; the
// command is the world's (`world.runs`), which the mock of a chat's start and of the terminal read.
// Only the picture's first project is in a repository (as in mocks/git.ts), and with `worktree` the
// project of mocks/worktrees.ts.

import type { FileVersion_Serialize, ProjectWorktree_Serialize as ProjectWorktree } from '$lib/ipc/bindings';
import { patternProblem } from '$lib/worktrees/setup.svelte';
import { mockProjectRepos } from './git';
import { ATLAS } from './reference';
import { okData, wait, type MockArea } from './registry';

/** The brief's protected names, as the core refuses them in a pattern. */
const PROTECTED = ['.credentials.json', '.claude.json', '.config.json', '.oauth_refresh.lock'];

const refused = (code: string, message: string) => ({
  status: 'error' as const,
  error: { kind: 'refused' as const, code, message },
});

/** The project of mocks/worktrees.ts, a repository with worktrees. */
const WORKTREE_PROJECT = 'mockp1';

function versionOf(n: number, patterns: readonly string[]): FileVersion_Serialize {
  const size = patterns.reduce((sum, p) => sum + p.length + 1, 0);
  return { size, mtimeMs: 1_795_000_000_000 + n * 1000, tag: `${size}-${n}`, sha256: null };
}

export const worktreeSetup: MockArea = {
  flags: {
    'worktree-setup-none': 'the first project’s new worktrees copy nothing and run nothing',
    'worktree-setup-changed': '.worktreeinclude is changed outside after it was read',
    'worktree-setup-slow': 'what a project gives its new worktrees is never read',
    'worktree-setup-failed': 'what a project gives its new worktrees cannot be read',
    'worktree-setup-run':
      'with worktree: the project’s new worktrees run `pnpm install` with their first chat',
  },
  init: (world) => {
    if (world.flags.has('ref') && !world.flags.has('worktree-setup-none'))
      world.runs.set(ATLAS, 'pnpm install');
    if (world.flags.has('worktree-setup-run')) world.runs.set(WORKTREE_PROJECT, 'pnpm install');
  },
  api: (world) => {
    const on = (flag: string) => world.flags.has(flag);
    const files = new Map<string, { patterns: string[]; n: number }>();
    if (on('ref') && !on('worktree-setup-none')) files.set(ATLAS, { patterns: ['.env'], n: 1 });
    let changes = on('worktree-setup-changed');
    const read = (id: string): ProjectWorktree => {
      const file = files.get(id);
      return {
        repository: mockProjectRepos(id).length > 0 || (id === WORKTREE_PROJECT && on('worktree')),
        patterns: file ? [...file.patterns] : [],
        version: file ? versionOf(file.n, file.patterns) : null,
        run: world.runs.get(id) ?? null,
      };
    };
    return {
      projectWorktreeGet: async (id) => {
        if (on('worktree-setup-slow')) return new Promise(() => {});
        await wait(90);
        if (on('worktree-setup-failed')) return refused('unavailable', 'the file system call failed');
        return okData(read(id));
      },
      projectWorktreeSet: async (id, change) => {
        await wait(160);
        if (change.patterns) {
          if (!read(id).repository)
            return refused('notARepository', 'the project folder is not inside a git repository');
          // The file someone else changed meanwhile.
          if (changes) {
            changes = false;
            const file = files.get(id) ?? { patterns: [], n: 0 };
            files.set(id, { patterns: [...file.patterns, '.env.local'], n: file.n + 1 });
          }
          const now = files.get(id);
          const seen = change.version?.tag ?? null;
          if ((now ? versionOf(now.n, now.patterns).tag : null) !== seen)
            return refused('conflict', 'the file changed on disk');
          const patterns = change.patterns.map((p) => p.trim()).filter(Boolean);
          if (patterns.length > 50) return refused('tooManyPatterns', 'at most 50 patterns');
          for (const p of patterns) {
            const problem = patternProblem(p);
            if (problem) return refused(problem, p);
            const name = p.replace(/^!?\/?/u, '').split(/[/\\]/u);
            if (name.some((part) => PROTECTED.includes(part.toLowerCase())))
              return refused('protectedName', p);
          }
          if (patterns.length === 0) files.delete(id);
          else files.set(id, { patterns, n: (now?.n ?? 0) + 1 });
        }
        if (change.run != null) {
          const run = change.run.trim();
          if (run === '') world.runs.delete(id);
          else world.runs.set(id, run);
        }
        return okData(read(id));
      },
    };
  },
};
