// What the strip of a checkout says: one thing at a time, the most
// pressing first. Success says nothing there; the Git tab's card says for a moment how an operation
// that it showed running ended.

import type { GitFailure, GitOp, InProgress, OpNote, RepoDetail } from './api';
import type { RunningOp } from './ops.svelte';

/** How long the card says that an operation went well, ms. */
export const DONE_MS = 4000;

/**
 * An operation the card showed running went well; the state before it and what the core said of
 * it, for what it says.
 */
export interface Done {
  readonly op: GitOp;
  readonly before: RepoDetail | null;
  readonly note?: OpNote | null;
}

export type StripState =
  | { kind: 'failed'; failure: GitFailure; op: GitOp }
  | { kind: 'running'; run: RunningOp }
  | { kind: 'unfinished'; op: InProgress }
  /** Changes that did not come back wait in the newest stash. */
  | { kind: 'waiting' }
  /** Files with an AI sign-in stayed out. */
  | { kind: 'keptOut'; files: readonly string[] }
  | { kind: 'submodules'; paths: readonly string[] }
  | { kind: 'detached'; label: string }
  | ({ kind: 'done' } & Done);

export interface StripFacts {
  readonly failure: { readonly failure: GitFailure; readonly op: GitOp } | null;
  readonly running: readonly RunningOp[];
  readonly detail: RepoDetail | null;
  readonly note: OpNote | null;
  /** The submodules whose line was closed. */
  readonly closed: string;
  readonly done?: Done | null;
}

/** `done`: the card's, which also says how an operation it showed running ended. */
export function stripOf(
  { failure, running, detail, note, closed, done = null }: StripFacts,
  withDone = false,
): StripState | null {
  if (failure) return { kind: 'failed', ...failure };
  const slow = running.find((run) => run.slow);
  if (slow) return { kind: 'running', run: slow };
  if (detail?.op) return { kind: 'unfinished', op: detail.op };
  if (note?.kind === 'carryConflict' || note?.kind === 'autostashConflict') return { kind: 'waiting' };
  if (note?.kind === 'keptOut') return { kind: 'keptOut', files: note.files };
  const behind = note?.kind === 'submodules' ? note.paths : (detail?.submodulesBehind ?? []);
  if (behind.length > 0 && behind.join('\n') !== closed) return { kind: 'submodules', paths: behind };
  if (withDone && done) return { kind: 'done', ...done };
  const head = detail?.brief.head;
  if (head?.kind === 'detached') return { kind: 'detached', label: head.label };
  return null;
}
