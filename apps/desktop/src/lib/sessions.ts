// Pure helpers for the sidebar's session list.

import type { SessionListItem } from '$lib/ipc/client';

export interface SessionGroup {
  projectPath: string;
  /** The folder name shown as the group title. */
  name: string;
  items: SessionListItem[];
}

/** Groups non-archived sessions by project, newest activity first within a group. */
export function groupSessions(items: readonly SessionListItem[], query = ''): SessionGroup[] {
  const needle = query.trim().toLocaleLowerCase();
  const groups = new Map<string, SessionListItem[]>();
  for (const item of items) {
    if (item.session.archived) continue;
    if (needle && !`${item.session.title} ${item.projectPath}`.toLocaleLowerCase().includes(needle)) continue;
    const list = groups.get(item.projectPath) ?? [];
    list.push(item);
    groups.set(item.projectPath, list);
  }
  return [...groups.entries()]
    .map(([projectPath, list]) => ({
      projectPath,
      name: projectPath.split(/[\\/]/).filter(Boolean).pop() ?? projectPath,
      items: list.sort(
        (a, b) => (b.lastEventAt ?? b.session.createdAt) - (a.lastEventAt ?? a.session.createdAt),
      ),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Profile colours come from the database: only #rrggbb reaches a style property. */
export function safeColor(value: string, fallback = 'var(--text-faint)'): string {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}
