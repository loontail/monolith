// What the side bar lists (docs/design/redesign/shell.md 2.5): every project with the chats it shows,
// and the rows in the order the arrow keys walk them. Pure.

import { strongest, type ChatMark } from '$lib/attention/marks';
import { chatsByProject, LISTED_CHATS, listedChats } from '$lib/chats';
import type { ProjectId, ProjectItem, SessionListItem } from '$lib/ipc/client';

export interface SideGroup {
  readonly project: ProjectItem;
  readonly expanded: boolean;
  /** A collapsed project shows the strongest mark of its chats. */
  readonly mark: ChatMark | null;
  /** The chats an expanded project shows, the most recent first. */
  readonly shown: readonly SessionListItem[];
  /** "Show all" or "Show fewer" stands after them. */
  readonly more: 'all' | 'fewer' | null;
  /** It has no chat at all. */
  readonly empty: boolean;
}

export interface SideInput {
  projects: readonly ProjectItem[];
  chats: readonly SessionListItem[];
  /** The chat of the first tab. */
  openId: string | null;
  expanded: { has(id: ProjectId): boolean };
  /** Projects that list every chat. */
  allShown: { has(id: ProjectId): boolean };
  mark(chat: SessionListItem): ChatMark | null;
}

export function sideGroups({ projects, chats, openId, expanded, allShown, mark }: SideInput): SideGroup[] {
  const byProject = chatsByProject(chats);
  return projects.map((project): SideGroup => {
    const own = byProject.get(project.id) ?? [];
    const base = { project, empty: own.length === 0 };
    if (!expanded.has(project.id))
      return { ...base, expanded: false, mark: strongest(own.map(mark)), shown: [], more: null };
    const all = allShown.has(project.id);
    const { shown, hidden } = listedChats(own, { all, openId, marks: mark });
    // With every chat that needs the user or works listed anyway, there may be none to fold away.
    const fewer = all && listedChats(own, { all: false, openId, marks: mark }).hidden > 0;
    return {
      ...base,
      expanded: true,
      mark: null,
      shown,
      more: hidden > 0 ? 'all' : fewer && own.length > LISTED_CHATS ? 'fewer' : null,
    };
  });
}

// ---- The rows, by the names they carry (`data-side-row`) ----

export const projectRow = (id: ProjectId): string => `project:${id}`;
export const chatRow = (id: string): string => `chat:${id}`;
export const missingRow = (id: ProjectId): string => `missing:${id}`;
export const moreRow = (id: ProjectId): string => `more:${id}`;

/** The rows of the list, in their order. */
export function sideRows(groups: readonly SideGroup[]): string[] {
  return groups.flatMap(({ project, expanded, shown, more }) => [
    projectRow(project.id),
    ...(expanded && project.missing ? [missingRow(project.id)] : []),
    ...shown.map((chat) => chatRow(chat.session.id)),
    ...(more ? [moreRow(project.id)] : []),
  ]);
}
