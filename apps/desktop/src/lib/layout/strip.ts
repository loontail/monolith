// One set of tabs; the strip shows one set at a time (sets.ts keeps one per project). First its
// head: the chat of the project the user looks at, or the project's New chat page; then the tabs
// opened from any of its chats or from its New chat, each carrying its own project; then at most one
// temporary tab (Inbox) that goes as soon as another tab shows. Going to another chat of the project
// changes the head only. Pure functions over plain data, so the model is tested without a window;
// stores/layout.svelte.ts keeps the sets.

import type { ProjectId, WsScope } from '$lib/ipc/bindings';
import type { SessionId } from '$lib/runtime/types';

/** The kinds of components/shell/registry.ts (`TABS`). */
export type TabKind = 'chat' | 'new' | 'inbox' | 'file' | 'doc' | 'git' | 'browser';

/** The tabs that show only while they are on screen. */
export type TempKind = 'inbox';

/** Where a file's tab points: a root by its folder (ids last one run) and a path in it. */
export interface TabTarget {
  /** The scope whose roots hold `base` (a chat's, a project's or a worktree's). */
  scope: WsScope;
  /** The root's folder as the system shows it. */
  base: string;
  /** Relative to `base`, with `/`; "" is the root itself. */
  path: string;
}

/** What a file's tab shows of its file. */
export type FileMode = 'preview' | 'edit' | 'diff' | 'blame' | 'history';

/** The place in a file a link, a result or a problem asked for. */
export interface Reveal {
  /** Counts up with every request, so the same place shows again. */
  n: number;
  /** 1-based; null: the first line that holds `find`. */
  line: number | null;
  /** In UTF-16 units of the line, the end outside. */
  from?: number;
  to?: number;
  find?: string;
}

export interface TabRef {
  /** Unique in the strip. */
  readonly id: string;
  readonly kind: TabKind;
  /** The tab's own name; chat, New chat, Inbox and Git tabs take theirs from the registry. */
  title: string;
  /** The project it belongs to; null for a web page and Inbox. */
  projectId: ProjectId | null;
  target?: TabTarget;
  /** An unsaved new file's number (`file:untitled:<n>`). */
  untitled?: number;
  /** The chat of the first tab; the chat a document belongs to. */
  chatId?: SessionId | null;
  /** What a file's tab shows; without it what its kind of file opens in. */
  mode?: FileMode;
  /** The place a file's tab was asked to show; never stored. */
  reveal?: Reveal | null;
  /** Replaced by the next preview until kept. */
  preview?: boolean;
}

export interface Strip {
  /** The project whose set it is; null: the set of no project (New chat before there is one). */
  projectId: ProjectId | null;
  /** The head, which the first tab shows: a chat of the project; null: the project's New chat. */
  chatId: SessionId | null;
  /** The closable tabs, in order. */
  open: TabRef[];
  /** The temporary tab; it is always the active one. */
  temp: TempKind | null;
  active: string;
  /** Where closing the temporary tab returns. */
  back: string | null;
  /** Tab ids, most recently active first. */
  recent: string[];
  /** Closed tabs, the last closed first. */
  closed: TabRef[];
}

/** The first tab's id while a chat is the head, and while New chat is. */
export const CHAT_TAB = 'chat';
export const NEW_TAB = 'new';
export const INBOX_TAB = 'inbox';

export const MAX_TABS = 60;
export const MAX_CLOSED = 20;
/** Tabs read back from storage: far more than a strip can come to hold, so none is cut off. */
const MAX_STORED = 500;

/** The tabs beside which the right panel can show. */
const WITH_PANELS: ReadonlySet<TabKind> = new Set(['chat', 'file', 'doc']);

export const hasPanels = (kind: TabKind): boolean => WITH_PANELS.has(kind);

/**
 * A path as the strip compares it: two spellings of one file are one tab. The one place to
 * change when a system with case-sensitive paths is added.
 */
export const pathKey = (path: string): string => path.toLowerCase();

/** The id of a tab for `target` of `kind`. */
export function targetId(kind: TabKind, target: Pick<TabTarget, 'base' | 'path'>): string {
  return `${kind}:${pathKey(target.base)}|${pathKey(target.path)}`;
}

export const gitId = (projectId: ProjectId): string => `git:${projectId}`;
export const docId = (chatId: SessionId, name: string): string => `doc:${chatId}:${name}`;
export const untitledId = (n: number): string => `file:untitled:${n}`;

/** A project's set as it starts: its New chat alone. */
export function emptyStrip(projectId: ProjectId | null = null): Strip {
  return {
    projectId,
    chatId: null,
    open: [],
    temp: null,
    active: NEW_TAB,
    back: null,
    recent: [NEW_TAB],
    closed: [],
  };
}

/** The first tab: the head chat's, else New chat's. */
export const headId = (s: Pick<Strip, 'chatId'>): string => (s.chatId === null ? NEW_TAB : CHAT_TAB);

/** The ids on screen, in order. */
function idsOf(s: Strip): string[] {
  return [headId(s), ...s.open.map((t) => t.id), ...(s.temp ? [s.temp] : [])];
}

/**
 * The tabs on screen, in order. The head carries the set's project; `projects` stand in for a set of
 * no project: the chat's, and the composer's for New chat.
 */
export function tabsOf(
  s: Strip,
  projects: { chat: ProjectId | null; composer: ProjectId | null } = { chat: null, composer: null },
): TabRef[] {
  const plain = (id: 'new' | 'inbox'): TabRef => ({
    id,
    kind: id,
    title: '',
    projectId: id === 'new' ? (s.projectId ?? projects.composer) : null,
  });
  const first: TabRef =
    s.chatId === null
      ? plain('new')
      : { id: CHAT_TAB, kind: 'chat', title: '', projectId: s.projectId ?? projects.chat, chatId: s.chatId };
  return [first, ...s.open, ...(s.temp ? [plain(s.temp)] : [])];
}

/** Whether `id` has a close mark: an opened tab or the temporary one, never the first. */
export function closable(s: Strip, id: string): boolean {
  return s.temp === id || s.open.some((t) => t.id === id);
}

const touch = (recent: readonly string[], id: string): string[] => [id, ...recent.filter((x) => x !== id)];

/** Makes `id` the active tab; a temporary tab that is left goes. */
export function activate(s: Strip, id: string): Strip {
  if (!idsOf(s).includes(id) || s.active === id) return s;
  const recent = s.temp ? s.recent.filter((x) => x !== s.temp) : s.recent;
  return { ...s, temp: null, back: null, active: id, recent: touch(recent, id) };
}

/**
 * Another head: chat `chatId` of the project, or its New chat (null). The head's tab keeps its place
 * by recency, and the documents stay as they are. The head comes on screen unless `stay`: then the
 * tab that is active stays it (a page beside the chat keeps the focus).
 */
export function showHead(s: Strip, chatId: SessionId | null, options: { stay?: boolean } = {}): Strip {
  const head = chatId === null ? NEW_TAB : CHAT_TAB;
  let next = s;
  if (s.chatId !== chatId) {
    const from = headId(s);
    const swap = (x: string) => (x === from ? head : x);
    next = {
      ...s,
      chatId,
      active: swap(s.active),
      back: s.back === null ? null : swap(s.back),
      recent: s.recent.map(swap),
    };
  }
  return options.stay ? next : activate(next, head);
}

/**
 * The chat New chat started: its tab takes New chat's place, and the documents stay. While another
 * chat is the head the set stays as it is.
 */
export function startChat(s: Strip, id: SessionId, options: { stay?: boolean } = {}): Strip {
  return s.chatId !== null && s.chatId !== id ? s : showHead(s, id, options);
}

/** Inbox comes on screen after the set's tabs. */
export function showTemp(s: Strip, kind: TempKind): Strip {
  if (s.temp === kind) return s;
  const recent = s.temp ? s.recent.filter((x) => x !== s.temp) : s.recent;
  return { ...s, temp: kind, back: s.temp ? s.back : s.active, active: kind, recent: touch(recent, kind) };
}

export interface OpenOptions {
  /** A kept tab (Ctrl+click, a double click); otherwise a preview. */
  keep?: boolean;
  /** Open without switching to it (a middle click). */
  background?: boolean;
}

/**
 * Opens `tab`: one with the same id is activated (and kept when asked, with its place and mode
 * updated); a preview replaces the last preview in place; anything else goes to the end.
 */
export function openTab(s: Strip, tab: TabRef, options: OpenOptions = {}): Strip {
  const keep = options.keep === true;
  let open: TabRef[];
  let replaced: string | null = null;
  if (s.open.some((t) => t.id === tab.id)) {
    open = s.open.map((t) =>
      t.id === tab.id
        ? {
            ...t,
            reveal: tab.reveal ?? t.reveal,
            mode: tab.mode ?? t.mode,
            preview: keep ? false : t.preview,
          }
        : t,
    );
  } else {
    const fresh: TabRef = { ...tab, preview: !keep };
    const at = keep ? -1 : s.open.findIndex((t) => t.preview);
    replaced = s.open[at]?.id ?? null;
    open = at < 0 ? [...s.open, fresh] : s.open.map((t, i) => (i === at ? fresh : t));
  }
  // The preview that gave way hands its place over.
  const swap = (x: string) => (x === replaced ? tab.id : x);
  const recent = [...new Set(s.recent.map(swap))];
  // One that opens behind the active tab is the next most recent: it is not the first to give way.
  if (!recent.includes(tab.id)) recent.splice(1, 0, tab.id);
  const next: Strip = {
    ...s,
    open,
    active: swap(s.active),
    back: s.back === null ? null : swap(s.back),
    recent,
    closed: s.closed.filter((t) => t.id !== tab.id),
  };
  return options.background ? next : activate(next, tab.id);
}

/**
 * The tab that has to give way in a strip that is too full: the least recent file that is not
 * on screen and does not stay (unsaved edits, the tab just opened). Null: there is
 * room, or only tabs that never close by themselves are left (those, Git, browser).
 */
export function overflow(s: Strip, stays: (id: string) => boolean): string | null {
  if (s.open.length + 1 <= MAX_TABS) return null;
  const at = (id: string) => {
    const i = s.recent.indexOf(id);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const candidates = s.open.filter((t) => t.kind === 'file' && t.id !== s.active && !stays(t.id));
  return candidates.sort((a, b) => at(b.id) - at(a.id))[0]?.id ?? null;
}

/** Closes what has to give way until the strip has room, or nothing more may go. */
export function makeRoom(s: Strip, stays: (id: string) => boolean, options: CloseOptions = {}): Strip {
  let next = s;
  for (let id = overflow(next, stays); id !== null; id = overflow(next, stays))
    next = closeTabs(next, [id], options);
  return next;
}

/** Keeps a preview tab (its name stops being italic). */
export function keepTab(s: Strip, id: string): Strip {
  if (!s.open.some((t) => t.id === id && t.preview)) return s;
  return { ...s, open: s.open.map((t) => (t.id === id ? { ...t, preview: false } : t)) };
}

export interface CloseOptions {
  /** They come back after everything that was closed before them. */
  last?: boolean;
}

/**
 * Closes tabs. The active one hands over to its left neighbour; the temporary one to the tab
 * the user came from.
 */
export function closeTabs(s: Strip, ids: readonly string[], options: CloseOptions = {}): Strip {
  const gone = new Set(ids.filter((id) => closable(s, id)));
  if (gone.size === 0) return s;
  const order = idsOf(s);
  /** `id`, or the nearest tab to its left that stays (the first one always does). */
  const survivor = (id: string): string => {
    for (let i = Math.max(0, order.indexOf(id)); i > 0; i--) {
      const at = order[i] as string;
      if (!gone.has(at) && at !== s.temp) return at;
    }
    return headId(s);
  };
  const tempGone = s.temp !== null && gone.has(s.temp);
  const temp = tempGone ? null : s.temp;
  const back = s.back === null ? null : survivor(s.back);
  const active = tempGone ? (back ?? headId(s)) : temp !== null ? s.active : survivor(s.active);
  const closed = s.open
    .filter((t) => gone.has(t.id))
    .reverse()
    .map((t) => ({ ...t, preview: false }));
  return {
    ...s,
    open: s.open.filter((t) => !gone.has(t.id)),
    temp,
    back: temp === null ? null : back,
    active,
    recent: touch(
      s.recent.filter((id) => !gone.has(id)),
      active,
    ),
    closed: (options.last ? [...s.closed, ...closed] : [...closed, ...s.closed]).slice(0, MAX_CLOSED),
  };
}

/** Drops the closed tabs that cannot come back. */
export function forgetClosed(s: Strip, keep: (tab: TabRef) => boolean): Strip {
  return s.closed.every(keep) ? s : { ...s, closed: s.closed.filter(keep) };
}

/** Close others: every closable tab except `id`, which is on screen afterwards. */
export function closeOthers(s: Strip, id: string): Strip {
  const kept = activate(s, id);
  return closeTabs(
    kept,
    idsOf(kept).filter((x) => x !== id),
  );
}

/** Close to the right of `id`. */
export function closeToRight(s: Strip, id: string): Strip {
  const order = idsOf(s);
  const at = order.indexOf(id);
  return at < 0 ? s : closeTabs(s, order.slice(at + 1));
}

/** Closes the opened tabs without unsaved edits (`dirty` names those that have them). */
export function closeSaved(s: Strip, dirty: (id: string) => boolean): Strip {
  return closeTabs(
    s,
    s.open.filter((t) => !dirty(t.id)).map((t) => t.id),
  );
}

/** Opens the last closed tab again (kept, at the end). */
export function reopenClosed(s: Strip): Strip {
  const [last, ...rest] = s.closed;
  return last ? openTab({ ...s, closed: rest }, last, { keep: true }) : s;
}

/**
 * Moves an opened tab to `index` of the strip; the first tab stays first, a temporary one last. A
 * preview that is moved is kept.
 */
export function moveTab(s: Strip, id: string, index: number): Strip {
  const found = s.open.find((t) => t.id === id);
  if (!found) return s;
  const tab = found.preview ? { ...found, preview: false } : found;
  const rest = s.open.filter((t) => t.id !== id);
  const at = Math.min(rest.length, Math.max(0, index - 1));
  const open = [...rest.slice(0, at), tab, ...rest.slice(at)];
  return open.every((t, i) => t === s.open[i]) ? s : { ...s, open };
}

/** Updates a tab's title, place or mode. */
export function patchTab(
  s: Strip,
  id: string,
  patch: Partial<Pick<TabRef, 'title' | 'reveal' | 'mode'>>,
): Strip {
  if (!s.open.some((t) => t.id === id)) return s;
  return { ...s, open: s.open.map((t) => (t.id === id ? { ...t, ...patch } : t)) };
}

/**
 * Points tab `id` at another file (a rename or move, an unsaved new file saved): it takes `next`'s
 * id, title and target, and its mode when it names one, and keeps its place. Nothing happens when
 * `next` is open already.
 */
export function retargetTab(s: Strip, id: string, next: TabRef): Strip {
  if (!s.open.some((t) => t.id === id) || (next.id !== id && s.open.some((t) => t.id === next.id))) return s;
  const swap = (x: string) => (x === id ? next.id : x);
  return {
    ...s,
    open: s.open.map((t) =>
      t.id === id
        ? {
            ...t,
            id: next.id,
            title: next.title,
            target: next.target,
            untitled: next.untitled,
            ...(next.mode ? { mode: next.mode } : {}),
          }
        : t,
    ),
    active: swap(s.active),
    back: s.back === null ? null : swap(s.back),
    recent: s.recent.map(swap),
    closed: s.closed.filter((t) => t.id !== next.id),
  };
}

/**
 * The tab `step` away from the active one, around the ends: by recency (Ctrl+Tab) or by place
 * (Ctrl+PageDown).
 */
export function neighbour(s: Strip, step: 1 | -1, order: 'recent' | 'strip'): string {
  const ids = order === 'recent' ? s.recent : idsOf(s);
  if (ids.length < 2) return s.active;
  const at = Math.max(0, ids.indexOf(s.active));
  return ids[(at + step + ids.length) % ids.length] ?? s.active;
}

/** The tabs of a project. */
export const tabsOfProject = (s: Strip, projectId: ProjectId): TabRef[] =>
  s.open.filter((t) => t.projectId === projectId);

/** A project is gone: so are its tabs, the closed ones too. */
export function dropProject(s: Strip, projectId: ProjectId): Strip {
  const open = tabsOfProject(s, projectId).map((t) => t.id);
  const reopenable = s.closed.some((t) => t.projectId === projectId);
  if (open.length === 0 && !reopenable) return s;
  return forgetClosed(closeTabs(s, open), (t) => t.projectId !== projectId);
}

/**
 * A chat is gone or archived: its documents close, the closed ones too; where it was the head, New
 * chat takes its place, on screen when the chat or one of its documents was. The project's other
 * tabs stay.
 */
export function dropChat(s: Strip, chatId: SessionId): Strip {
  const own = (t: TabRef) => t.chatId === chatId;
  const open = s.open.filter(own).map((t) => t.id);
  const on = (s.chatId === chatId && s.active === CHAT_TAB) || open.includes(s.active);
  const next = forgetClosed(closeTabs(s, open), (t) => !own(t));
  if (next.chatId !== chatId) return next;
  return showHead(next, null, { stay: !on });
}

/** The chats and the projects of the strip's tabs, the closed ones' too, that `known` is without. */
export function strangers(s: Strip, known: Known): { chats: SessionId[]; projects: ProjectId[] } {
  const without = <T>(all: readonly (T | null | undefined)[], list: Iterable<T>): T[] => {
    const here = new Set(list);
    return [...new Set(all)].filter((id): id is T & {} => id !== null && id !== undefined && !here.has(id));
  };
  const tabs = [...s.open, ...s.closed];
  return {
    chats: without([s.chatId, ...tabs.map((t) => t.chatId)], known.chats),
    projects: without(
      tabs.map((t) => t.projectId),
      known.projects,
    ),
  };
}

// ---- Storage ----

/** A web page's tab: its address is the page's, so it is never stored. */
const isWebPage = (tab: TabRef) => tab.kind === 'browser' && !tab.target;

export type StoredStrip = Pick<Strip, 'projectId' | 'chatId' | 'open' | 'active' | 'recent' | 'closed'>;

/** A tab as it is stored: without the place it was asked to show. */
function stored(tab: TabRef): TabRef {
  const out = { ...tab };
  delete out.reveal;
  return out;
}

/**
 * The strip as it is stored: without web pages (where the user browsed stays in the identity's
 * own folder; an HTML file's tab is a file's, and is kept) and without the temporary tab.
 */
export function storable(s: Strip): StoredStrip {
  const keeps = (tabs: readonly TabRef[]) => tabs.filter((t) => !isWebPage(t)).map(stored);
  const open = keeps(s.open);
  const here = new Set([headId(s), ...open.map((t) => t.id)]);
  const recent = s.recent.filter((id) => here.has(id));
  const active = [s.temp ? s.back : s.active, ...recent].find((id) => id !== null && here.has(id));
  return {
    projectId: s.projectId,
    chatId: s.chatId,
    open,
    active: active ?? headId(s),
    recent,
    closed: keeps(s.closed),
  };
}

type Raw = Record<string, unknown>;
const record = (value: unknown): Raw | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : null;
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

const SCOPE_KINDS: readonly unknown[] = ['chat', 'project', 'worktree'] satisfies WsScope['kind'][];

function readTarget(value: unknown): TabTarget | undefined {
  const v = record(value);
  const scope = record(v?.scope);
  if (!v || !scope || typeof v.base !== 'string' || typeof v.path !== 'string') return undefined;
  if (!SCOPE_KINDS.includes(scope.kind) || typeof scope.id !== 'string') return undefined;
  return { scope: { kind: scope.kind, id: scope.id } as WsScope, base: v.base, path: v.path };
}

const MODES: readonly FileMode[] = ['preview', 'edit', 'diff', 'blame', 'history'];

/** One stored tab; null for anything that is not one. */
function readTab(value: unknown): TabRef | null {
  const v = record(value);
  if (!v) return null;
  const kind = v.kind as TabKind;
  const target = readTarget(v.target);
  const chatId = text(v.chatId);
  const projectId = text(v.projectId) ?? (target?.scope.kind === 'project' ? target.scope.id : null);
  const title = (text(v.title) ?? '').slice(0, 400);
  const base = {
    title,
    projectId,
    preview: v.preview === true,
    ...(MODES.includes(v.mode as FileMode) ? { mode: v.mode as FileMode } : {}),
  };
  switch (kind) {
    case 'file':
      if (target) return { ...base, id: targetId(kind, target), kind, target };
      return projectId && typeof v.untitled === 'number' && Number.isInteger(v.untitled)
        ? { ...base, id: untitledId(v.untitled), kind, untitled: v.untitled, preview: false }
        : null;
    case 'browser':
      return target ? { ...base, id: targetId(kind, target), kind, target } : null;
    case 'git':
      return projectId ? { ...base, id: gitId(projectId), kind, preview: false } : null;
    case 'doc': {
      const name = /^doc:[^:]+:([a-z][a-zA-Z0-9-]{0,39})$/u.exec(text(v.id) ?? '')?.[1];
      return chatId && name ? { ...base, id: docId(chatId, name), kind, chatId, preview: false } : null;
    }
    default:
      // The chat, New chat and Inbox are never among the opened tabs; other kinds are unknown.
      return null;
  }
}

/** What the app knows: its chats (at the start without the archived ones) and projects. */
export interface Known {
  chats: Iterable<SessionId>;
  projects: Iterable<ProjectId>;
  /** A chat's project: a chat of another project is no head of a project's set. */
  projectOf?: (chat: SessionId) => ProjectId | null;
}

/**
 * The strip read back from storage. Tabs of unknown projects, of chats that are gone or
 * archived, and web pages are left out; a head that is gone gives New chat its place. A record of an
 * earlier version names no project: sets.ts gives it one. A strip that was too full still is:
 * `makeRoom`.
 */
export function restore(raw: unknown, known: Known): Strip {
  const value = record(raw);
  if (!value) return emptyStrip();
  const chats = new Set(known.chats);
  const projects = new Set(known.projects);
  const stays = (t: TabRef) =>
    (t.projectId === null || projects.has(t.projectId)) && (!t.chatId || chats.has(t.chatId));
  /** A file opened from a chat that is gone or archived is looked for in its project. */
  const scoped = (t: TabRef): TabRef =>
    t.target?.scope.kind === 'chat' && t.projectId !== null && !chats.has(t.target.scope.id)
      ? { ...t, target: { ...t.target, scope: { kind: 'project', id: t.projectId } } }
      : t;
  const read = (list: unknown, max: number): TabRef[] => {
    const out: TabRef[] = [];
    for (const item of Array.isArray(list) ? list : []) {
      const tab = readTab(item);
      if (tab && stays(tab) && !out.some((t) => t.id === tab.id)) out.push(scoped(tab));
      if (out.length >= max) break;
    }
    return out;
  };
  const project = text(value.projectId);
  const projectId = project !== null && projects.has(project) ? project : null;
  const chat = text(value.chatId);
  const ours = (id: SessionId) => projectId === null || !known.projectOf || known.projectOf(id) === projectId;
  const chatId = chat !== null && chats.has(chat) && ours(chat) ? chat : null;
  const open = read(value.open, MAX_STORED);
  const first = headId({ chatId });
  const here = new Set([first, ...open.map((t) => t.id)]);
  const stored = text(value.active);
  const active = stored !== null && here.has(stored) ? stored : first;
  const recent = (Array.isArray(value.recent) ? value.recent : []).filter(
    (id): id is string => typeof id === 'string' && here.has(id),
  );
  // A tab the list of recent ones lost still has its place in it, as the least recent.
  const all = [...new Set([...recent, first, ...open.map((t) => t.id)])];
  return {
    projectId,
    chatId,
    open,
    temp: null,
    active,
    back: null,
    recent: touch(all, active),
    closed: read(value.closed, MAX_CLOSED).filter((t) => !here.has(t.id)),
  };
}
