// Words for a repository's kind (W4-04): nothing for the project's own, otherwise nested,
// submodule, or the worktree's origin.

import type { Repo } from '$lib/git/compat';
import type { MessageKey } from '$lib/i18n/index.svelte';

type T = (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;

export function kindLabel(repo: Repo, t: T): string {
  switch (repo.kind) {
    case 'root':
      return '';
    case 'nested':
      return t('git.kind.nested');
    case 'submodule':
      return t('git.kind.submodule');
    case 'worktree':
      if (repo.worktree?.origin === 'monolith') return t('git.kind.worktree');
      if (repo.worktree?.origin === 'cli') return t('git.kind.cliWorktree');
      return t('git.kind.external');
  }
}
