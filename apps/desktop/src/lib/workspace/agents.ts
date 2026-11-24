// What the chats do to files (W3-14, L11; ide §4.5-§4.6): the paths an agent is writing
// right now (autosave waits for them) and the files a chat has edited (the "edited by
// Claude" marks on tabs and tree rows). Read from the sessions store; nothing here writes
// or sends anything. The review queue is `review.ts` (W4-03).

/** The tools that write a file (ide §4.5). */
export const EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/** A path as compared here: backslashes, lower case (as Windows compares), no trailing slash. */
export function normPath(path: string): string {
  return path.replaceAll('/', '\\').replace(/\\+$/u, '').toLowerCase();
}

/** The absolute path of `rel` (with `/`) in the folder `base`. */
export function joinPath(base: string, rel: string): string {
  if (!rel) return base;
  const sep = base.endsWith('\\') ? '' : '\\';
  return `${base}${sep}${rel.replaceAll('/', '\\')}`;
}

/** The file a write tool's input names (`file_path`, or `notebook_path` for NotebookEdit). */
export function editTarget(input: unknown): string | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const v = input as Record<string, unknown>;
  const path = v.file_path ?? v.notebook_path;
  return typeof path === 'string' && path.trim() ? path : null;
}

/** The parts of a chat item this module reads (ToolItem, SubagentItem). */
export interface ItemLike {
  readonly kind: string;
  readonly name?: string;
  readonly phase?: string;
  readonly input?: unknown;
  readonly children?: readonly ItemLike[];
}

export interface CardLike {
  readonly status: string;
  readonly request: { readonly payload: unknown };
}

/** The parts of a live chat this module reads. */
export interface ChatLike {
  readonly id: string;
  /** A turn or a card is in progress (`LiveSession.working`). */
  readonly working: boolean;
  readonly items: readonly ItemLike[];
  readonly openCards: readonly CardLike[];
  /** Finished edits and writes (the Changes panel), oldest first. */
  readonly edits: readonly { readonly input?: unknown; readonly startedAt?: number }[];
  readonly title: string;
}

function walk(items: readonly ItemLike[], out: Set<string>, depth = 0): void {
  if (depth > 8) return;
  for (const item of items) {
    if (item.kind === 'tool' && item.phase === 'running' && EDIT_TOOLS.has(item.name ?? '')) {
      const path = editTarget(item.input);
      if (path) out.add(normPath(path));
    }
    if (item.children?.length) walk(item.children, out, depth + 1);
  }
}

/**
 * The files an agent is writing now: a write tool started and not finished in a chat whose
 * turn runs, or an open permission card for a write tool.
 */
export function writesInFlight(chats: Iterable<ChatLike>): Set<string> {
  const out = new Set<string>();
  for (const chat of chats) {
    for (const card of chat.openCards) {
      if (card.status !== 'open' && card.status !== 'sending') continue;
      const p = card.request.payload as Record<string, unknown> | null;
      if (p && typeof p === 'object' && EDIT_TOOLS.has(String(p.toolName ?? ''))) {
        const path = editTarget(p.toolInput);
        if (path) out.add(normPath(path));
      }
    }
    if (chat.working) walk(chat.items, out);
  }
  return out;
}

export interface EditedBy {
  chatId: string;
  title: string;
  /** When its last edit of the file started (ms). */
  at: number;
}

/**
 * The files the chats edited (normalized absolute path → the chat that edited it last).
 * `waits` leaves out a chat's edits the user reviewed (W4-03: reviewing clears the marks).
 */
export function editedFiles(
  chats: Iterable<ChatLike>,
  waits: (chatId: string, key: string) => boolean = () => true,
): Map<string, EditedBy> {
  const out = new Map<string, EditedBy>();
  for (const chat of chats) {
    for (const edit of chat.edits) {
      const path = editTarget(edit.input);
      if (!path) continue;
      const key = normPath(path);
      if (!waits(chat.id, key)) continue;
      const at = edit.startedAt ?? 0;
      const known = out.get(key);
      if (!known || known.at <= at) out.set(key, { chatId: chat.id, title: chat.title, at });
    }
  }
  return out;
}
