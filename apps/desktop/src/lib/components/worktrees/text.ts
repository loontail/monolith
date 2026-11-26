// The words of the worktree UI that depend on a code from the core (W2-11): why a worktree
// cannot be made here, and what each removal check found (BG-56).

import { en, type MessageKey } from '$lib/i18n/en';
import type { Params } from '$lib/i18n/index.svelte';
import type { RemovalItem } from '$lib/runtime/types';

type Translate = (key: MessageKey, params?: Params) => string;

const PROBLEMS: Readonly<Record<string, MessageKey>> = {
  projectMissing: 'worktree.problem.projectMissing',
  notARepository: 'worktree.problem.notARepository',
  noCommits: 'worktree.problem.noCommits',
  gitMissing: 'worktree.problem.gitMissing',
  gitTooOld: 'worktree.problem.gitTooOld',
  hooksUntrusted: 'worktree.problem.hooksUntrusted',
};

/** Why no worktree can be made in this project, in words. */
export function problemText(code: string, t: Translate): string {
  return t(PROBLEMS[code] ?? 'worktree.problem.other');
}

const isKey = (key: string): key is MessageKey => Object.hasOwn(en, key);

/** What a check found, for its row: `worktree.check.<id>.<state>`, else a generic line. */
export function checkText(item: RemovalItem, base: string, t: Translate): string {
  const key = `worktree.check.${item.id}.${item.state}`;
  const params = { count: item.count, base: item.detail ?? base };
  if (isKey(key)) return t(key, params);
  if (item.state === 'unknown') return t('worktree.check.unknown', { detail: item.detail ?? item.id });
  return t('worktree.check.other', { id: item.id });
}
