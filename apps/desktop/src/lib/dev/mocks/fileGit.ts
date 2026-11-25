// DEV ONLY. What git says of one file (flag `file-git`): its changes and who wrote its lines, for the
// Diff and Blame of a file's tab, on top of the world's repositories (./git.ts; after it in the order).

import { useGitApi, type DiffLine, type DiffLineKind } from '$lib/git/api';
import { fileDiff, ok, refused } from '$lib/git/fake';
import { worldGitApi } from './git';
import type { MockArea } from './registry';

const DAY = 86_400_000;

/** The drawn change of session.rs: two lines went, four came. */
const DRAWN: readonly [DiffLineKind, number | null, number | null, string][] = [
  ['context', 88, 88, 'pub fn resize(&self, cols: u16, rows: u16) {'],
  ['del', 89, null, '    self.pty.resize(cols, rows);'],
  ['add', null, 89, '    let (cols, rows) = size_for(cols, rows);'],
  ['add', null, 90, '    self.last_size.store(pack(cols, rows));'],
  ['add', null, 91, '    self.pty.resize(cols, rows);'],
  ['context', 90, 92, '}'],
  ['context', 91, 93, ''],
  ['context', 92, 94, 'pub fn replay(&self) -> Replay {'],
  ['del', 93, null, '    Replay::new(&self.ring)'],
  ['add', null, 95, '    Replay::sized(&self.ring, self.last_size.load())'],
  ['context', 94, 96, '}'],
];

const lines = (): DiffLine[] =>
  DRAWN.map(([kind, old, now, text]) => ({ kind, old, new: now, text, noNewline: false }));

const commit = (id: string, name: string, days: number, summary: string) => ({
  id: id.repeat(40),
  author: { name, email: `${name.toLowerCase()}@example.invalid` },
  time: Date.now() - days * DAY,
  summary,
  uncommitted: false,
});

const COMMITS = [
  commit('a', 'Sam', 3, 'Clamp the size to the runtime limits'),
  commit('b', 'Lee', 12, 'Keep the last size as one number'),
  commit('c', 'Noor', 40, 'Start a session in its own console'),
  { ...commit('0', 'You', 0, ''), uncommitted: true },
];

/** Runs of lines, by their last one. */
const RUNS: readonly [last: number, commit: number][] = [
  [26, 2],
  [33, 0],
  [57, 1],
  [80, 2],
  [86, 0],
  [91, 3],
  [94, 2],
  [95, 3],
  [400, 2],
];

export const fileGit: MockArea = {
  flags: { 'file-git': 'git has the changes and the authors of crates/runtime/src/session.rs' },
  init: (world) => {
    if (!world.flags.has('file-git')) return;
    const drawn = (path: string) => path.endsWith('session.rs');
    useGitApi(
      worldGitApi(world, {
        gitDiff: (_repo, source) =>
          drawn(source.path)
            ? ok(
                fileDiff({
                  path: source.path,
                  hunks: [{ oldStart: 88, newStart: 88, section: '', lines: lines() }],
                }),
              )
            : ok(fileDiff({ path: source.path, what: 'empty', hunks: [] })),
        gitBlame: (_repo, path) =>
          drawn(path)
            ? ok({
                commits: COMMITS,
                lines: Array.from({ length: 400 }, (_, i) => RUNS.find(([last]) => i + 1 <= last)?.[1] ?? 2),
                truncated: false,
              })
            : refused('notTracked'),
      }),
    );
  },
};
