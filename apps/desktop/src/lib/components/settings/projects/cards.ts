// What other areas put on a project's page (docs/design/redesign/accounts-settings.md 7.1): cards between
// its head and its folders, shown while the folder is there, and rows under its trust. An area adds a
// line; GP-4: the cards "Git profile" and "New worktree", and the foreign folders.

import type { Component } from 'svelte';
import type { ProjectItem } from '$lib/ipc/client';

export interface ProjectPart {
  readonly id: string;
  readonly component: Component<{ project: ProjectItem }>;
}

export const PROJECT_CARDS: readonly ProjectPart[] = [];

export const TRUST_ROWS: readonly ProjectPart[] = [];
