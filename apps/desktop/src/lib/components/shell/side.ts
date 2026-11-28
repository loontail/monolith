// What the side bar shows: the projects of its switcher (the pinned ones in their order, then the
// others, the most recently used first), and the chats of the one project its list shows, or of
// every project in its Inbox, as rows of a few heights, so a list of any length draws only the rows
// in view. Pure.

import type { ChatMark } from '$lib/attention/marks';
import { chatsByProject, lastActivity, nestForks } from '$lib/chats';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { ProjectId, ProjectItem, SessionListItem } from '$lib/ipc/client';
import type { SessionId } from '$lib/runtime/types';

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

/** The name of a group of rows: a project's pinned chats and the others; the Inbox's three. */
export type SideLabel = 'pinned' | 'chats' | 'needsYou' | 'stopped' | 'unread';

/**
 * A row: `id` names it (`data-side-row`). A chat's tile has one line; one that needs the user, or
 * failed, says why on a second; in the Inbox every tile has the second line (a new result names its
 * project there). `calm`: the Inbox has nothing. `archived`: how many of the project's chats are
 * archived, which it shows under it while `open`.
 */
export type SideRow =
  | { readonly kind: 'label'; readonly id: string; readonly label: SideLabel }
  | { readonly kind: 'missing' | 'empty' | 'calm'; readonly id: string }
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
      /** It has a second line: why it needs the user or stopped, or (in the Inbox) its project. */
      readonly reason: boolean;
      /** A row of the Inbox: its project's square stands at its end. */
      readonly inbox: boolean;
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

/** A mark that is said in words on the tile's second line. */
export const hasReason = (mark: ChatMark | null): boolean => mark === 'needsYou' || mark === 'failed';

/** A chat's tile. */
export function tileOf(
  chat: SessionListItem,
  {
    mark = null,
    depth = 0,
    pinned = false,
    inbox = false,
  }: { mark?: ChatMark | null; depth?: number; pinned?: boolean; inbox?: boolean } = {},
): Extract<SideRow, { kind: 'chat' }> {
  const reason = inbox || hasReason(mark);
  return { kind: 'chat', id: chatRow(chat.session.id), chat, depth, pinned, mark, reason, inbox };
}

const byRecent = (a: SessionListItem, b: SessionListItem) => lastActivity(b) - lastActivity(a);

/**
 * The rows of a project's list: a missing folder first, then its pinned chats under "Pinned", then
 * the others, the most recent first with each fork right under the chat it continues ("Chats" only
 * where "Pinned" stands above); at the end "Archived N" when some are, and, while it is open, those.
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
  if (top.length > 0 && rest.length > 0)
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

export interface InboxInput {
  /** Every chat; archived ones are left out. */
  chats: readonly SessionListItem[];
  /** The chats that need the user, the longest wait first (the Inbox's own order). */
  waiting: readonly SessionListItem[];
  mark(chat: SessionListItem): ChatMark | null;
}

/**
 * The rows of the Inbox in the side bar, over every project: "Needs you" (the longest wait first),
 * "Stopped" (failed or cut) and "Finished, not read" (a new result), the most recent first in the
 * last two; a chat stands in one group only. Nothing in any: one row that says so.
 */
export function inboxRows({ chats, waiting, mark }: InboxInput): SideRow[] {
  const rows: SideRow[] = [];
  const waits = new Set(waiting.map((c) => c.session.id));
  const rest = chats
    .filter((c) => !c.session.archived && !waits.has(c.session.id))
    .map((c) => ({ c, mark: mark(c) }))
    .sort((a, b) => byRecent(a.c, b.c));
  const group = (label: SideLabel, list: readonly { c: SessionListItem; mark: ChatMark | null }[]) => {
    if (list.length === 0) return;
    rows.push({ kind: 'label', id: `label:${label}:inbox`, label });
    for (const { c, mark: m } of list) rows.push(tileOf(c, { mark: m, inbox: true }));
  };
  group(
    'needsYou',
    waiting.filter((c) => !c.session.archived).map((c) => ({ c, mark: 'needsYou' as const })),
  );
  group(
    'stopped',
    rest.filter((x) => x.mark === 'failed'),
  );
  group(
    'unread',
    rest.filter((x) => x.mark === 'result'),
  );
  if (rows.length === 0) rows.push({ kind: 'calm', id: 'calm:inbox' });
  return rows;
}

/** How many chats the Inbox lists, and in how many projects. */
export function inboxCount(rows: readonly SideRow[]): { chats: number; projects: number } {
  const chats = rows.filter((r): r is Extract<SideRow, { kind: 'chat' }> => r.kind === 'chat');
  return { chats: chats.length, projects: new Set(chats.map((r) => r.chat.session.projectId)).size };
}

/** A row that takes the focus (labels and "No chats yet" are words). */
export const focusable = (row: SideRow): boolean =>
  row.kind === 'chat' || row.kind === 'missing' || row.kind === 'archived';

// ---- Time ----

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MONTH = 30.4375 * DAY;
const YEAR = 365.25 * DAY;

/** [up to this long, the length of its unit, its words]: days up to 13, weeks up to 8. */
const AGES: readonly (readonly [until: number, unit: number, words: MessageKey])[] = [
  [HOUR, MINUTE, 'shell.side.age.minutes'],
  [DAY, HOUR, 'shell.side.age.hours'],
  [14 * DAY, DAY, 'shell.side.age.days'],
  [9 * WEEK, WEEK, 'shell.side.age.weeks'],
  [24 * MONTH, MONTH, 'shell.side.age.months'],
];

/** How long ago a chat was used, as short as a tile has room for: "now", "4m", "3h", "2d", "1w". */
export function tinyAge(at: number, now: number, t: (key: MessageKey, params?: Params) => string): string {
  const ms = now - at;
  if (!(ms >= MINUTE)) return t('shell.side.age.now');
  const step = AGES.find(([until]) => ms < until);
  return t(step?.[2] ?? 'shell.side.age.years', { n: Math.floor(ms / (step?.[1] ?? YEAR)) });
}

// ---- Heights ----

/** The gap between rows, px. */
export const ROW_GAP = 2;
/** A row of one line, px. */
export const ROW_PX = 30;
/** What the second line of a tile adds, px. */
export const REASON_PX = 16;
/** A group's name, px. */
export const LABEL_PX = 26;

/** A row's height, without the gap after it. */
export function rowHeight(row: SideRow): number {
  if (row.kind === 'label') return LABEL_PX;
  if (row.kind === 'chat' && row.reason) return ROW_PX + REASON_PX;
  return ROW_PX;
}

/** Where each row starts, and the height of all of them (without a gap after the last). */
export function rowTops(rows: readonly SideRow[]): { tops: number[]; total: number } {
  const tops: number[] = [];
  let y = 0;
  for (const row of rows) {
    tops.push(y);
    y += rowHeight(row) + ROW_GAP;
  }
  return { tops, total: Math.max(0, y - ROW_GAP) };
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
