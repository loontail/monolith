// The table the stories of ColumnHeads and ColumnEdges resize: a commit list as Git's graph has it,
// its widths kept nowhere (a store without storage), so every story starts as the table is drawn.

import { ColumnStore, ColumnWidths, type ColumnSpec } from '../../../src/columns.svelte';

export const SPECS: readonly ColumnSpec[] = [
  { id: 'refs', min: 60, max: 300, initial: 120, give: 2 },
  { id: 'graph', min: 40, max: 400, initial: 80, give: 1 },
  { id: 'message', min: 160, max: 100_000, initial: 160, fill: true },
  { id: 'author', min: 60, max: 240, initial: 110, give: 3, from: 520 },
  { id: 'when', min: 60, max: 200, initial: 90, give: 4 },
];

export const HEADS = [
  { id: 'refs', label: 'Branches', class: 'px-2' },
  { id: 'graph', label: 'Graph', class: 'px-2' },
  { id: 'message', label: 'Message', class: 'px-2' },
  { id: 'author', label: 'Author', class: 'px-2' },
  { id: 'when', label: 'When', class: 'justify-end px-2' },
] as const;

export const COMMITS = [
  { refs: 'main', message: 'Clamp the width of the side panel', author: 'Ada', when: '2 hours ago' },
  { refs: '', message: 'Read the transcript once, at open', author: 'Grace', when: 'Yesterday' },
  { refs: 'task/store', message: 'Rename the store', author: 'Ada', when: '3 days ago' },
  { refs: '', message: 'Keep the tabs per project', author: 'Linus', when: 'Last week' },
  { refs: 'v0.9.0', message: 'Release 0.9.0', author: 'Grace', when: 'Last month' },
];

/** A table's columns, kept nowhere. */
export const columnsOf = (table: string) => new ColumnWidths(table, SPECS, new ColumnStore(() => null));
