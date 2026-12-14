// What the side bar shows: the projects of its switcher (the pinned ones in their order, then the
// others, the most recently used first), and the chats of the one project its list shows, as rows
// of two heights (a group's name, a row), so a list of any length draws only the rows in view. Pure.

import type { ChatMark } from '$lib/attention/marks';
import { chatsByProject, lastActivity, nestForks } from '$lib/chats';
import type { ProjectId, ProjectItem, SessionListItem } from '$lib/ipc/client';
import type { SessionId } from '$lib/runtime/types';
import {
  GROUP_GAP as GROUPS_APART,
  ROW,
  ROW_GAP as ROWS_APART,
  ROW_LABEL,
} from '@monolith/design-system/sizes';

// ---- The projects ----

/** When a project was used last: its most recent chat's activity; 0 without chats. */
export function lastUsed(chats: readonly SessionListItem[]): Map<ProjectId, number> {
  const out = new Map<ProjectId, number>();
  for (const chat of chats) {
    if (chat.session.archived) continue;
    const at = lastActivity(chat);
    if (at > (out.get(chat.session.projectId) ?? 0)) out.set(chat.session.projectId, at);
  }
  return out;
}

/** The projects, the most recently used first, else in the core's order. */
export function byUse(projects: readonly ProjectItem[], chats: readonly SessionListItem[]): ProjectItem[] {
  const used = lastUsed(chats);
  return projects
    .map((project, at) => ({ project, at, used: used.get(project.id) ?? 0 }))
    .sort((a, b) => b.used - a.used || a.at - b.at)
    .map((x) => x.project);
}

export interface SwitchInput {
  /** In the core's order. */
  projects: readonly ProjectItem[];
  /** The pinned ones, in their order. */
  pinned: readonly ProjectId[];
  chats: readonly SessionListItem[];
  /** What is typed: only the projects whose name has it, in the same order. */
  query?: string;
}

export interface Switch {
  readonly pinned: readonly ProjectItem[];
  /** Every other project, the most recently used first. */
  readonly recent: readonly ProjectItem[];
}

/** The projects of the switcher: the pinned ones in their order, then all the others by use. */
export function switchProjects({ projects, pinned, chats, query = '' }: SwitchInput): Switch {
  const typed = query.trim().toLowerCase();
  const finds = (p: ProjectItem) => typed === '' || p.name.toLowerCase().includes(typed);
  const pins = pinned.flatMap((id) => projects.filter((p) => p.id === id));
  const pinnedIds = new Set(pins.map((p) => p.id));
  const others = byUse(
    projects.filter((p) => !pinnedIds.has(p.id)),
    chats,
  );
  return { pinned: pins.filter(finds), recent: others.filter(finds) };
}

/** How many chats need the user in each project that has one. */
export function waitingByProject(waiting: readonly SessionListItem[]): Map<ProjectId, number> {
  const out = new Map<ProjectId, number>();
  for (const chat of waiting) out.set(chat.session.projectId, (out.get(chat.session.projectId) ?? 0) + 1);
  return out;
}

/**
 * What a project's square on the folded rail and its row in the switcher say first of its chats:
 * needs you, then failed, then works, then a new result. A failure outranks work here (a tab and the
 * Inbox put work first): this is where a project that went wrong is found.
 */
export const PROJECT_MARKS: readonly ChatMark[] = ['needsYou', 'failed', 'working', 'result'];

/** The strongest mark of each project's chats (archived ones aside). */
export function projectMarks(
  chats: readonly SessionListItem[],
  mark: (chat: SessionListItem) => ChatMark | null,
): Map<ProjectId, ChatMark | null> {
  const out = new Map<ProjectId, ChatMark | null>();
  for (const [project, own] of chatsByProject(chats)) {
    let best: ChatMark | null = null;
    for (const m of own.map(mark))
      if (m && (best === null || PROJECT_MARKS.indexOf(m) < PROJECT_MARKS.indexOf(best))) best = m;
    out.set(project, best);
  }
  return out;
}

/**
 * The project the list shows: the one the user picked in the switcher, else the one in view, else
 * the first pinned one, else the first one.
 */
export function shownProject(
  projects: readonly ProjectItem[],
  picked: ProjectId | null,
  inView: ProjectId | null,
  pinned: readonly ProjectId[],
): ProjectItem | null {
  const find = (id: ProjectId | null | undefined) =>
    id === null || id === undefined ? undefined : projects.find((p) => p.id === id);
  return find(picked) ?? find(inView) ?? find(pinned[0]) ?? projects[0] ?? null;
}

// ---- The list ----

/** The name of a group of rows: a project's pinned chats and the others. */
export type SideLabel = 'pinned' | 'chats';

/**
 * A row: `id` names it (`data-side-row`). A chat's tile has one line; one that needs the user, or
 * failed, says why on a second. `archived`: how many of the project's chats are archived, which it
 * shows under it while `open`.
 */
export type SideRow =
  | { readonly kind: 'label'; readonly id: string; readonly label: SideLabel }
  | { readonly kind: 'missing' | 'empty'; readonly id: string }
  | {
      readonly kind: 'archived';
      readonly id: string;
      readonly project: ProjectId;
      readonly count: number;
      readonly open: boolean;
    }
  | {
      readonly kind: 'chat';
      readonly id: string;
      readonly chat: SessionListItem;
      /** How deep under the chat it forks: 0 for one of its own, 1 for a fork, 2 for a fork's fork... */
      readonly depth: number;
      readonly pinned: boolean;
      readonly mark: ChatMark | null;
      /** Its tooltip says why it needs the user or stopped, after its title. */
      readonly reason: boolean;
    };

export const chatRow = (id: string): string => `chat:${id}`;

export interface ListInput {
  project: ProjectItem;
  /** The chats; the project's own are listed, its archived ones only while `archived`. */
  chats: readonly SessionListItem[];
  /** Its pinned chats, in their order. */
  pinned: readonly SessionId[];
  mark(chat: SessionListItem): ChatMark | null;
  /** Its archived chats show under "Archived N". */
  archived?: boolean;
}

/** A mark that is said in words in the tile's tooltip. */
export const hasReason = (mark: ChatMark | null): boolean => mark === 'needsYou' || mark === 'failed';

/** A chat's tile. */
export function tileOf(
  chat: SessionListItem,
  {
    mark = null,
    depth = 0,
    pinned = false,
  }: { mark?: ChatMark | null; depth?: number; pinned?: boolean } = {},
): Extract<SideRow, { kind: 'chat' }> {
  return { kind: 'chat', id: chatRow(chat.session.id), chat, depth, pinned, mark, reason: hasReason(mark) };
}

const byRecent = (a: SessionListItem, b: SessionListItem) => lastActivity(b) - lastActivity(a);

/**
 * The rows of a project's list: a missing folder first, then its pinned chats under "Pinned", then
 * the others under "Chats", the most recent first with each fork right under the chat it continues;
 * at the end "Archived N" when some are, and, while it is open, those.
 */
export function sideRows({ project, chats, pinned, mark, archived = false }: ListInput): SideRow[] {
  const own = chatsByProject(chats).get(project.id) ?? [];
  const rows: SideRow[] = [];
  if (project.missing) rows.push({ kind: 'missing', id: `missing:${project.id}` });
  const chat = (item: SessionListItem, depth: number, isPinned: boolean): SideRow =>
    tileOf(item, { mark: mark(item), depth, pinned: isPinned });
  const top = pinned.flatMap((id) => own.filter((c) => c.session.id === id));
  const topIds = new Set(top.map((c) => c.session.id));
  if (top.length > 0) {
    rows.push({ kind: 'label', id: `label:pinned:${project.id}`, label: 'pinned' });
    for (const item of top) rows.push(chat(item, 0, true));
  }
  const rest = own.filter((c) => !topIds.has(c.session.id));
  if (rest.length > 0 || own.length === 0)
    rows.push({ kind: 'label', id: `label:chats:${project.id}`, label: 'chats' });
  for (const { chat: item, depth } of nestForks(rest)) rows.push(chat(item, depth, false));
  if (own.length === 0) rows.push({ kind: 'empty', id: `empty:${project.id}` });
  const gone = chats.filter((c) => c.session.archived && c.session.projectId === project.id).sort(byRecent);
  if (gone.length > 0) {
    rows.push({
      kind: 'archived',
      id: archivedRow(project.id),
      project: project.id,
      count: gone.length,
      open: archived,
    });
    if (archived) for (const { chat: item, depth } of nestForks(gone)) rows.push(chat(item, depth, false));
  }
  return rows;
}

export const archivedRow = (id: ProjectId): string => `archived:${id}`;

/** A row that takes the focus (labels and "No chats yet" are words). */
export const focusable = (row: SideRow): boolean =>
  row.kind === 'chat' || row.kind === 'missing' || row.kind === 'archived';

// ---- The status of a tile ----

/**
 * What a chat's tile draws after its title for its mark: a spinner while it works, amber for news
 * for the user (it needs them, or has a result they have not read), red when it failed, a turn was
 * cut or a limit stopped it; nothing at rest, and no room kept for it before the title. The mark's
 * own name goes with it (`markText`), so "New result" is not read as "Needs you", and a limit says
 * until when. Where a row has an icon of its own, the mark takes the icon's place: the tab strip's
 * head (`Tab.svelte`) and Search's chat rows (`SearchList.svelte`).
 */
export const TILE_STATUS: Readonly<Record<ChatMark, 'working' | 'needsYou' | 'failed'>> = {
  working: 'working',
  needsYou: 'needsYou',
  result: 'needsYou',
  failed: 'failed',
};

// ---- Heights ----

/** The gap between rows of a group, px. */
export const ROW_GAP = ROWS_APART;
/** The room over a group's name after another group: more than inside a group, so groups read. */
export const GROUP_GAP = GROUPS_APART;
/** The room over "Archived N". */
export const ARCHIVED_GAP = 8;
/** A row, of one line whatever it says, px. */
export const ROW_PX = ROW;
/** A group's name, px: its words at its foot, 4 px over the gap to its first row. */
export const LABEL_PX = ROW_LABEL;

/** A row's height, without the gap after it. */
export function rowHeight(row: SideRow): number {
  if (row.kind === 'label') return LABEL_PX;
  return ROW_PX;
}

/** The room between a row and the one before it. */
function gapBefore(row: SideRow): number {
  if (row.kind === 'label') return GROUP_GAP;
  if (row.kind === 'archived') return ARCHIVED_GAP;
  return ROW_GAP;
}

/** Where each row starts, and the height of all of them (without room before the first). */
export function rowTops(rows: readonly SideRow[]): { tops: number[]; total: number } {
  const tops: number[] = [];
  let y = 0;
  rows.forEach((row, at) => {
    if (at > 0) y += gapBefore(row);
    tops.push(y);
    y += rowHeight(row);
  });
  return { tops, total: y };
}

/** Rows drawn above and below the view. */
const AROUND = 8;

/** The first row that ends below `y`. */
function rowAt(tops: readonly number[], y: number): number {
  let lo = 0;
  let hi = tops.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((tops[mid + 1] ?? Infinity) <= y) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The rows in view, [from, to), of a list scrolled by `top` in a box `height` tall. */
export function rowsInView(tops: readonly number[], top: number, height: number): [from: number, to: number] {
  const count = tops.length;
  const from = Math.max(0, rowAt(tops, top) - AROUND);
  const to = Math.min(count, rowAt(tops, top + height) + 1 + AROUND);
  return [Math.min(from, to), to];
}
