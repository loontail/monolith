// The composer: what a key does in the box, the `/`
// list, attachments, and the words of the model, permission and effort choices. Nothing here sends
// on its own: every send is the user's key or click.

import type { MessageKey } from '$lib/i18n/index.svelte';
import { EFFORTS, PERMISSION_MODES, type Effort, type PermissionMode } from '$lib/runtime/types';
import type { SlashCommand } from './events';

/** What a key in the box does; the open `/` and `@` lists take their own keys first. */
export type ComposerKey = 'send' | 'newline' | 'editQueued' | null;

export type ComposerKeyLike = Pick<
  KeyboardEvent,
  'key' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'isComposing' | 'keyCode'
>;

export interface KeyContext {
  /** What the keymap makes of the key in the chat's column (`keymap.match`). */
  action: string | null;
  /** The box holds no text and no file. */
  empty: boolean;
  /** A message waits in the queue that Edit can take back. */
  queued: boolean;
}

/**
 * Send and New line are the keymap's (`chat.send`, `chat.newLine`); Up in an empty box edits the
 * last queued message. An open IME composition owns its keys (AltGr never reaches the keymap as a
 * chord). Esc does nothing here: it closes an open list, and never stops a turn.
 */
export function composerKey(e: ComposerKeyLike, ctx: KeyContext): ComposerKey {
  if (e.isComposing || e.keyCode === 229) return null;
  if (ctx.action === 'chat.send') return 'send';
  if (ctx.action === 'chat.newLine') return 'newline';
  const bare = !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey;
  if (bare && e.key === 'ArrowUp' && ctx.empty && ctx.queued) return 'editQueued';
  return null;
}

/** The composer grows up to this many lines, then scrolls. */
export const COMPOSER_MAX_LINES = 10;

// ---------------------------------------------------------------------------------------
// The `/` menu

/** The command being typed: the draft starts with `/` and the caret is in that word. */
export function slashQuery(draft: string, caret: number): string | null {
  if (!draft.startsWith('/')) return null;
  const word = /^\/(\S*)/u.exec(draft)?.[0] ?? '/';
  if (caret < 1 || caret > word.length) return null;
  return word.slice(1);
}

/**
 * The most rows the `/` menu shows; the rest are counted in its last row. This also
 * bounds the menu's DOM, so a profile with many skills needs no virtual list.
 */
export const SLASH_LIMIT = 200;

/**
 * Where a command comes from (`commandsChanged.origin`): Claude
 * Code's own (`builtin`), a skill or command file of the user or the project (`custom`), a
 * plugin's (`<plugin>:<name>`), the account's synced skills (`account`), an MCP server's
 * prompt (`mcpPrompt`), or a bare name of init's list that none of these explains (`other`).
 */
export type CommandOrigin = 'custom' | 'plugin' | 'account' | 'mcpPrompt' | 'builtin' | 'other';

/** A group of the `/` menu: the recently used commands, then one per origin. */
export type SlashGroup = 'recent' | CommandOrigin;

/** The groups in the menu's order: recents first, the user's own next, built-ins last. */
export const SLASH_GROUPS: readonly SlashGroup[] = [
  'recent',
  'custom',
  'plugin',
  'account',
  'mcpPrompt',
  'builtin',
  'other',
];

/** At most this many recently used commands lead the menu. */
export const RECENT_SHOWN = 5;

const ORIGINS: readonly string[] = ['custom', 'plugin', 'account', 'mcpPrompt', 'builtin'];
const ACCOUNT_PREFIX = 'anthropic-skills:';

const bare = (name: string): string => name.replace(/^\//u, '');

/**
 * A command's origin: the one the runtime reported, else the same rules it uses (`builtin`,
 * `mcp__…`, the account's prefix, a plugin's `x:`), else `custom` for a name init lists as a
 * skill, else `other`.
 */
export function commandOrigin(
  c: Pick<SlashCommand, 'name' | 'origin' | 'builtin'>,
  skills: ReadonlySet<string> = new Set(),
): CommandOrigin {
  if (c.origin && ORIGINS.includes(c.origin)) return c.origin as CommandOrigin;
  if (c.builtin) return 'builtin';
  const name = bare(c.name);
  if (name.startsWith('mcp__')) return 'mcpPrompt';
  if (name.startsWith(ACCOUNT_PREFIX)) return 'account';
  if (name.includes(':')) return 'plugin';
  return skills.has(name) ? 'custom' : 'other';
}

/**
 * The namespace part of a command's name, shown faint before its own part: `issue-kit:`,
 * `anthropic-skills:`, `mcp__issues__`; '' for a plain name.
 */
export function commandPrefix(name: string): string {
  const mcp = /^mcp__.+?__(?=.)/u.exec(name);
  if (mcp) return mcp[0];
  const colon = name.lastIndexOf(':');
  return colon > 0 && colon < name.length - 1 ? name.slice(0, colon + 1) : '';
}

/** One row of the `/` menu. */
export interface SlashItem {
  /** The name as typed after `/` (what a pick inserts). */
  name: string;
  description: string | null;
  argumentHint: string | null;
  aliases: string[];
  origin: CommandOrigin;
  /** The faint namespace before the name's own part (`issue-kit:`), or ''. */
  prefix: string;
  /** The alias the query matched, when it matched an alias and not the name. */
  alias: string | null;
  /** The user ran it recently (it leads the menu). */
  recent: boolean;
}

export interface SlashSection {
  group: SlashGroup;
  items: SlashItem[];
}

export interface SlashMenuView {
  sections: SlashSection[];
  /** The rows in the order shown: what the arrows move through and Enter picks. */
  matches: SlashItem[];
  /** Matches beyond the limit ("N more, keep typing", never cut silently). */
  more: number;
}

export interface SlashOptions {
  /** Recently used command names, the latest first. */
  recents?: readonly string[];
  /** Commands that need the terminal (init `terminalSlashCommands`): never listed. */
  hidden?: readonly string[];
  /** Init's skills: a bare name among them is the user's or the project's. */
  skills?: readonly string[];
  limit?: number;
}

/** How well a query matches: higher is better, 0 is no match. */
interface Score {
  score: number;
  alias: string | null;
  /** The match is on the name or an alias (not the description only). */
  byName: boolean;
}

const NO_MATCH: Score = { score: 0, alias: null, byName: false };

const boundary = (s: string, i: number): boolean => i === 0 || /[-_:. ]/u.test(s[i - 1] ?? '');

/**
 * A fuzzy match of a name: `q`'s characters in order, the first one where a word of the name
 * starts ("gtst" is gen-tests, "rn" release-notes); the tightest such match, or null.
 */
function subsequence(s: string, q: string): { span: number; boundaries: number } | null {
  let best: { span: number; boundaries: number } | null = null;
  for (let start = s.indexOf(q[0] ?? ''); start >= 0; start = s.indexOf(q[0] ?? '', start + 1)) {
    if (!boundary(s, start)) continue;
    let at = start;
    let boundaries = 1;
    for (const ch of q.slice(1)) {
      at = s.indexOf(ch, at + 1);
      if (at < 0) break;
      if (boundary(s, at)) boundaries++;
    }
    if (at < 0) continue;
    const span = at - start + 1;
    if (!best || span < best.span) best = { span, boundaries };
  }
  return best;
}

/** Where a word of `text` starts with `q` (a description word, a name part after `-`, `:`, `_`). */
function wordStart(text: string, q: string): boolean {
  let i = text.indexOf(q);
  while (i >= 0) {
    if (i === 0 || /[^\p{L}\p{N}]/u.test(text[i - 1] ?? '')) return true;
    i = text.indexOf(q, i + 1);
  }
  return false;
}

/**
 * A command against the typed word (lower case, one word): the exact name or an alias, then
 * prefixes of the name, of its own part (after the namespace) and of an alias, then a name
 * part, a substring, a fuzzy match of its own part (two characters or more, from a word's
 * start), and last a word of the description that starts with it (two or more).
 */
function scoreOf(c: Pick<SlashItem, 'name' | 'aliases' | 'description' | 'prefix'>, q: string): Score {
  if (q === '') return { score: 1, alias: null, byName: true };
  const name = c.name.toLowerCase();
  const own = name.slice(c.prefix.length);
  const aliases = c.aliases.map((a) => bare(a).toLowerCase());
  const short = (n: string) => Math.max(0, 50 - (n.length - q.length));
  if (name === q) return { score: 1000, alias: null, byName: true };
  const exactAlias = c.aliases.find((_, i) => aliases[i] === q);
  if (exactAlias) return { score: 960, alias: bare(exactAlias), byName: true };
  if (own === q) return { score: 940, alias: null, byName: true };
  if (name.startsWith(q)) return { score: 850 + short(name), alias: null, byName: true };
  if (own.startsWith(q)) return { score: 800 + short(own), alias: null, byName: true };
  const prefixAlias = c.aliases.find((_, i) => aliases[i]?.startsWith(q));
  if (prefixAlias) return { score: 780, alias: bare(prefixAlias), byName: true };
  if (wordStart(name, q)) return { score: 720 + short(name), alias: null, byName: true };
  if (name.includes(q)) return { score: 680 + short(name), alias: null, byName: true };
  if (q.length >= 2) {
    const fuzzy = subsequence(own, q);
    if (fuzzy) {
      const tight = Math.max(0, 60 - (fuzzy.span - q.length) * 4);
      return { score: 500 + tight + fuzzy.boundaries * 10, alias: null, byName: true };
    }
  }
  const description = c.description?.toLowerCase() ?? '';
  if (q.length >= 2 && wordStart(description, q)) return { score: 400, alias: null, byName: false };
  return NO_MATCH;
}

const byName = (a: SlashItem, b: SlashItem): number => a.name.localeCompare(b.name);

/**
 * The `/` menu for the typed word: the chat's commands minus
 * the terminal-only ones, grouped by where they come from, recently used ones first. With
 * no query each group is in name order; with one, the fuzzy match on name, aliases and
 * description ranks the rows, a group's best row places the group, and recently used
 * commands the query names (by name or alias) still come first. At most `limit` rows.
 */
export function slashMenu(
  commands: readonly (SlashCommand | string)[],
  query: string,
  options: SlashOptions = {},
): SlashMenuView {
  const { recents = [], hidden = [], skills = [], limit = SLASH_LIMIT } = options;
  const q = query.toLowerCase();
  const skillSet = new Set(skills);
  const hide = new Set(hidden.map(bare));
  const seen = new Set<string>();
  const recentAt = new Map<string, number>();
  for (const name of recents) if (!recentAt.has(name)) recentAt.set(name, recentAt.size);
  const scored: { item: SlashItem; score: Score }[] = [];
  for (const raw of commands) {
    const c: SlashCommand =
      typeof raw === 'string' ? { name: raw, description: null, argumentHint: null } : raw;
    const name = bare(c.name);
    if (!name || seen.has(name) || hide.has(name)) continue;
    seen.add(name);
    const base = {
      name,
      description: c.description,
      argumentHint: c.argumentHint?.trim() || null,
      aliases: (c.aliases ?? []).map(bare).filter((a) => a && a !== name),
      origin: commandOrigin(c, skillSet),
      prefix: commandPrefix(name),
    };
    const score = scoreOf(base, q);
    if (score.score === 0) continue;
    const recent = (recentAt.get(name) ?? Infinity) < RECENT_SHOWN && score.byName;
    scored.push({ item: { ...base, alias: score.alias, recent }, score });
  }
  const rank = (a: { item: SlashItem; score: Score }, b: { item: SlashItem; score: Score }) =>
    q === '' ? byName(a.item, b.item) : b.score.score - a.score.score || byName(a.item, b.item);
  const recent = scored
    .filter((s) => s.item.recent)
    .sort((a, b) => (recentAt.get(a.item.name) ?? 0) - (recentAt.get(b.item.name) ?? 0));
  const groups = SLASH_GROUPS.slice(1).flatMap((group): { group: SlashGroup; rows: typeof scored }[] => {
    const rows = scored.filter((s) => !s.item.recent && s.item.origin === group).sort(rank);
    return rows.length > 0 ? [{ group, rows }] : [];
  });
  // With a query, the group whose best row matches best comes first (the menu's first row
  // is the best match); the fixed order breaks ties.
  if (q !== '') groups.sort((a, b) => (b.rows[0]?.score.score ?? 0) - (a.rows[0]?.score.score ?? 0));
  const ordered = [
    ...(recent.length > 0 ? [{ group: 'recent' as SlashGroup, rows: recent }] : []),
    ...groups,
  ];
  const sections: SlashSection[] = [];
  let left = limit;
  for (const { group, rows } of ordered) {
    if (left <= 0) break;
    const items = rows.slice(0, left).map((r) => r.item);
    left -= items.length;
    sections.push({ group, items });
  }
  const matches = sections.flatMap((s) => s.items);
  return { sections, matches, more: Math.max(0, scored.length - matches.length) };
}

/** The names the `/` menu lists for a query, in its order. */
export function slashMatches(
  commands: readonly (SlashCommand | string)[],
  query: string,
  options: SlashOptions = {},
): string[] {
  return slashMenu(commands, query, options).matches.map((m) => m.name);
}

/**
 * The command a message starts with, by its name or an alias, when the chat offers it: what
 * the recently used list records when the user sends it. Null for anything else.
 */
export function sentCommand(text: string, commands: readonly SlashCommand[]): string | null {
  const word = /^\/(\S+)/u.exec(text)?.[1];
  if (!word) return null;
  const w = word.toLowerCase();
  for (const c of commands) {
    const name = bare(c.name);
    if (name.toLowerCase() === w || (c.aliases ?? []).some((a) => bare(a).toLowerCase() === w)) return name;
  }
  return null;
}

/** The recently used list with `name` first (at most `max`, no repeats). */
export function noteRecent(list: readonly string[], name: string, max = 20): string[] {
  return [name, ...list.filter((n) => n !== name)].slice(0, max);
}

/**
 * Where `query` stands in `text`, [start, end) in `text`, ignoring case: the run itself, else its
 * letters in order (the fuzzy match of the `/` list). Empty when it does not.
 */
export function matchRanges(text: string, query: string): [number, number][] {
  const q = query.toLowerCase();
  if (q === '') return [];
  const lower = text.toLowerCase();
  const at = lower.indexOf(q);
  if (at >= 0) return [[at, at + q.length]];
  const out: [number, number][] = [];
  let from = 0;
  for (const ch of q) {
    const i = lower.indexOf(ch, from);
    if (i < 0) return [];
    const last = out.at(-1);
    if (last && last[1] === i) last[1] = i + 1;
    else out.push([i, i + 1]);
    from = i + 1;
  }
  return out;
}

/** The draft with the picked command in place of the typed word (nothing is sent). */
export function pickSlash(draft: string, command: string): { text: string; caret: number } {
  const rest = draft.replace(/^\/\S*/u, '').replace(/^ /u, '');
  const head = `/${command} `;
  return { text: head + rest, caret: head.length };
}

// ---------------------------------------------------------------------------------------
// Attachments

/** Image types Claude Code takes as content blocks. */
export const IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
/** Per image, as the API takes it. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_ATTACHMENTS = 10;

export type AttachProblem = 'type' | 'size' | 'count' | null;

export function attachProblem(type: string, size: number, count: number): AttachProblem {
  if (!IMAGE_TYPES.includes(type)) return 'type';
  if (size > MAX_IMAGE_BYTES) return 'size';
  if (count >= MAX_ATTACHMENTS) return 'count';
  return null;
}

export interface DraftAttachment {
  id: string;
  name: string;
  mediaType: string;
  size: number;
  dataBase64: string;
  /** A `data:` address for the preview (CSP img-src allows data:). */
  url: string;
}

let nextAttachment = 0;

function base64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk)
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

/** Reads a pasted or dropped image the user chose (a user action). */
export async function readAttachment(
  file: Pick<File, 'name' | 'type' | 'size' | 'arrayBuffer'>,
): Promise<DraftAttachment> {
  const data = base64(new Uint8Array(await file.arrayBuffer()));
  const ext = file.type.split('/')[1] ?? 'png';
  return {
    id: `att-${++nextAttachment}`,
    name: file.name || `image.${ext}`,
    mediaType: file.type,
    size: file.size,
    dataBase64: data,
    url: `data:${file.type};base64,${data}`,
  };
}

/** What a paste in the composer does. */
export type PasteAction = 'text' | 'attach';

/**
 * A paste: text stays text. Office apps (Excel, Word, OneNote) put a rendered picture of
 * the copied cells next to their text, and Chromium shows it as an image file; the text
 * wins, and Ctrl+Shift+V (`asImage`) pastes the picture instead. Files without plain text
 * (a copied image, whose clipboard may hold an HTML `<img>` only) attach.
 */
export function pasteAction(clip: {
  files: number;
  /** The clipboard's `text/plain`. */
  text: string;
  /** The paste came with Ctrl+Shift+V. */
  asImage: boolean;
}): PasteAction {
  if (clip.files === 0) return 'text';
  if (clip.asImage) return 'attach';
  return clip.text.trim() !== '' ? 'text' : 'attach';
}

/** A size: "512 B", "88 KB", "2.4 MB", "4.0 GB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

// ---------------------------------------------------------------------------------------
// Model, permission mode, effort

// The model list is the CLI's own catalog ($lib/chat/models); names come from there.
export { modelName } from './models';

export const MODE_LABEL: Readonly<Record<PermissionMode, MessageKey>> = {
  default: 'mode.default',
  acceptEdits: 'mode.acceptEdits',
  plan: 'mode.plan',
  auto: 'mode.auto',
};

export const MODE_HINT: Readonly<Record<PermissionMode, MessageKey>> = {
  default: 'mode.default.hint',
  acceptEdits: 'mode.acceptEdits.hint',
  plan: 'mode.plan.hint',
  auto: 'mode.auto.hint',
};

/** A reported mode as one a chat offers; anything else reads as Manual (for the chips). */
export function modeOf(mode: string | null | undefined): PermissionMode {
  return PERMISSION_MODES.includes(mode as PermissionMode) ? (mode as PermissionMode) : 'default';
}

/**
 * A mode's name: one a chat offers by its label, `manual` as Manual, any other mode the
 * CLI reports as it reported it, never as "Manual".
 */
export function modeName(mode: string | null | undefined, t: (key: MessageKey) => string): string {
  if (!mode || mode === 'manual') return t('mode.default');
  if (PERMISSION_MODES.includes(mode as PermissionMode)) return t(MODE_LABEL[mode as PermissionMode]);
  if (mode === 'bypassPermissions') return t('mode.bypass');
  if (mode === 'dontAsk') return t('mode.dontAsk');
  return mode;
}

export const EFFORT_LABEL: Readonly<Record<Effort, MessageKey>> = {
  low: 'effort.low',
  medium: 'effort.medium',
  high: 'effort.high',
  xhigh: 'effort.xhigh',
  max: 'effort.max',
};

/** What a level does, for the line under the effort switch. */
export const EFFORT_HINT: Readonly<Record<Effort, MessageKey>> = {
  low: 'effort.low.hint',
  medium: 'effort.medium.hint',
  high: 'effort.high.hint',
  xhigh: 'effort.xhigh.hint',
  max: 'effort.max.hint',
};

export { EFFORTS, PERMISSION_MODES };
