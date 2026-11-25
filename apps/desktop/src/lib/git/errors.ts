// What a command that threw, or a refusal, is to the Git views.

import type { GitError, GitFailure } from './api';

/** A thrown error as the core's refusals are. */
export const errorOf = (e: unknown): GitError => ({
  kind: 'platform',
  code: null,
  message: e instanceof Error ? e.message : String(e),
});

/** A refusal as a failed operation: the strip says both the same way. */
export const failureOf = (e: GitError): GitFailure => ({
  code: e.code ?? 'failed',
  subject: null,
  files: [],
  line: e.message,
  output: false,
  op: 0,
});

/** The id is not one of this run's lists any more, or the guard refuses the folder now. */
export const isStale = (e: GitError): boolean => e.code === 'repoUnknown' || e.code === 'repoRefused';
