// What other areas put on a project's page (docs/design/redesign/accounts-settings.md 7.1): cards between
// its head and its folders, shown while the folder is there, and rows under its trust. An area adds a
// line; GP-4: the cards "Git profile", "New worktree" and the browser profile, and the foreign folders.

import type { Component } from 'svelte';
import type { ProjectItem } from '$lib/ipc/client';
import ForeignFolderRow from './ForeignFolderRow.svelte';
import ProjectBrowserCard from './ProjectBrowserCard.svelte';
import ProjectGitCard from './ProjectGitCard.svelte';
import ProjectWorktreeCard from './ProjectWorktreeCard.svelte';

export interface ProjectPart {
  readonly id: string;
  readonly component: Component<{ project: ProjectItem }>;
}

export const PROJECT_CARDS: readonly ProjectPart[] = [
  { id: 'git-profile', component: ProjectGitCard },
  { id: 'worktree', component: ProjectWorktreeCard },
  // R27: the browser's own kind of profile, beside and apart from the Git profile.
  { id: 'browser-profile', component: ProjectBrowserCard },
];

export const TRUST_ROWS: readonly ProjectPart[] = [{ id: 'foreign-folders', component: ForeignFolderRow }];
