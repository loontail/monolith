// What the strip of a checkout says (docs/design/redesign/git.md 2.9): one thing at a time, the most
// pressing first. Success says nothing.

import type { GitFailure, GitOp, InProgress, OpNote, RepoDetail } from './api';
import type { RunningOp } from './ops.svelte';

export type StripState =
  | { kind: 'failed'; failure: GitFailure; op: GitOp }
  | { kind: 'running'; run: RunningOp }
  | { kind: 'unfinished'; op: InProgress }
  /** Changes that did not come back wait in the newest stash. */
  | { kind: 'waiting' }
  /** Files with an AI sign-in stayed out. */
  | { kind: 'keptOut'; files: readonly string[] }
  | { kind: 'submodules'; paths: readonly string[] }
  | { kind: 'detached'; label: string };

export interface StripFacts {
  readonly failure: { readonly failure: GitFailure; readonly op: GitOp } | null;
  readonly running: readonly RunningOp[];
  readonly detail: RepoDetail | null;
  readonly note: OpNote | null;
  /** The submodules whose line was closed. */
  readonly closed: string;
}

export function stripOf({ failure, running, detail, note, closed }: StripFacts): StripState | null {
  if (failure) return { kind: 'failed', ...failure };
  const slow = running.find((run) => run.slow);
  if (slow) return { kind: 'running', run: slow };
  if (detail?.op) return { kind: 'unfinished', op: detail.op };
  if (note?.kind === 'carryConflict' || note?.kind === 'autostashConflict') return { kind: 'waiting' };
  if (note?.kind === 'keptOut') return { kind: 'keptOut', files: note.files };
  const behind = note?.kind === 'submodules' ? note.paths : (detail?.submodulesBehind ?? []);
  if (behind.length > 0 && behind.join('\n') !== closed) return { kind: 'submodules', paths: behind };
  const head = detail?.brief.head;
  if (head?.kind === 'detached') return { kind: 'detached', label: head.label };
  return null;
}
