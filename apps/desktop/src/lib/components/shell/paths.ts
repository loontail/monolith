// Where a tab's file is: as the system spells it (tooltips, Copy path), and the folders it is in.

import type { TabRef, TabTarget } from '$lib/layout/strip';

/** The full path of the file a tab shows; null for a tab without one. */
export function filePath(tab: Pick<TabRef, 'kind' | 'target'>): string | null {
  const target = tab.target;
  if (!target || tab.kind === 'review') return null;
  if (target.path === '') return target.base;
  const separator = target.base.includes('/') && !target.base.includes('\\') ? '/' : '\\';
  const base = target.base.endsWith(separator) ? target.base.slice(0, -1) : target.base;
  return `${base}${separator}${target.path.split('/').join(separator)}`;
}

/** The folders a file is in, the outermost first. */
export function foldersOf(target: Pick<TabTarget, 'base' | 'path'>): string[] {
  const base = target.base.split(/[\\/]/u).filter(Boolean);
  // A file the user picked is its own root.
  return target.path === '' ? base.slice(0, -1) : [...base, ...target.path.split('/').slice(0, -1)];
}
