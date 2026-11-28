// What the side bar lists: every project with the chats it shows,
// as rows of one height, so a list of any length draws only the rows in view. Pure.

import { strongest, type ChatMark } from '$lib/attention/marks';
import { chatsByProject, listedChats, nestForks } from '$lib/chats';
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
    const few = listedChats(own, { all: false, openId, marks: mark });
    const all = allShown.has(project.id);
    // Every chat may be listed anyway; then there are none to fold away.
    const more = few.hidden === 0 ? null : all ? 'fewer' : 'all';
    return { ...base, expanded: true, mark: null, shown: all ? own : few.shown, more };
  });
}

// ---- The rows ----

/** Each row's height with the gap after it, px. */
export const ROW_PX = 31;

/** A row: `id` names it (`data-side-row`); the empty one is words, not a place to go to. */
export type SideRow =
  | {
      readonly kind: 'project' | 'missing' | 'empty' | 'more';
      readonly id: string;
      readonly group: SideGroup;
    }
  | {
      readonly kind: 'chat';
      readonly id: string;
      readonly group: SideGroup;
      readonly chat: SessionListItem;
      /** How deep under the chat it forks: 0 for one of its own, 1 for a fork, 2 for a fork's fork... */
      readonly depth: number;
    };

export const projectRow = (id: ProjectId): string => `project:${id}`;
export const chatRow = (id: string): string => `chat:${id}`;

/** The rows of the list, in their order. */
export function sideRows(groups: readonly SideGroup[]): SideRow[] {
  const rows: SideRow[] = [];
  for (const group of groups) {
    const { id } = group.project;
    rows.push({ kind: 'project', id: projectRow(id), group });
    if (!group.expanded) continue;
    if (group.project.missing) rows.push({ kind: 'missing', id: `missing:${id}`, group });
    // A fork stands right under the chat it continues.
    for (const { chat, depth } of nestForks(group.shown))
      rows.push({ kind: 'chat', id: chatRow(chat.session.id), group, chat, depth });
    if (group.empty) rows.push({ kind: 'empty', id: `empty:${id}`, group });
    if (group.more) rows.push({ kind: 'more', id: `more:${id}`, group });
  }
  return rows;
}

/** Rows drawn above and below the view. */
const AROUND = 8;

/** The rows in view, [from, to), of a list scrolled by `top` in a box `height` tall. */
export function rowsInView(count: number, top: number, height: number): [from: number, to: number] {
  const from = Math.max(0, Math.floor(top / ROW_PX) - AROUND);
  const to = Math.min(count, Math.ceil((top + height) / ROW_PX) + AROUND);
  return [Math.min(from, to), to];
}
