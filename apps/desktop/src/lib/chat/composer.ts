// The composer (docs/design/chat-structured.md 5, brief 8.7): what a key does, the `/`
// command menu, attachments, and the model / permission mode / effort choices. Nothing
// here sends on its own: every send is the user's Enter or click.

import type { MessageKey } from '$lib/i18n/index.svelte';
import { EFFORTS, PERMISSION_MODES, type Effort, type PermissionMode } from '$lib/runtime/types';

export type ComposerKey =
  'send' | 'newline' | 'interrupt' | 'menuUp' | 'menuDown' | 'menuPick' | 'menuClose' | null;

export type ComposerKeyLike = Pick<
  KeyboardEvent,
  'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'isComposing'
>;

export interface KeyContext {
  /** A turn runs: Esc interrupts it. */
  working: boolean;
  /** The `/` menu is open with at least one match. */
  menu: boolean;
}

/**
 * Enter sends; Shift+Enter and Ctrl+J add a newline; Esc interrupts only while a turn
 * runs. With the `/` menu open, arrows move, Enter or Tab picks, Esc closes it. Keys
 * during IME composition belong to the IME.
 */
export function composerKey(e: ComposerKeyLike, ctx: KeyContext): ComposerKey {
  if (e.isComposing || e.altKey || e.metaKey) return null;
  if (ctx.menu && !e.ctrlKey && !e.shiftKey) {
    if (e.key === 'ArrowUp') return 'menuUp';
    if (e.key === 'ArrowDown') return 'menuDown';
    if (e.key === 'Enter' || e.key === 'Tab') return 'menuPick';
    if (e.key === 'Escape') return 'menuClose';
  }
  if (e.key === 'Enter') {
    if (e.shiftKey) return 'newline';
    if (e.ctrlKey) return null;
    return 'send';
  }
  if (e.ctrlKey && !e.shiftKey && e.code === 'KeyJ') return 'newline';
  if (e.key === 'Escape' && !e.ctrlKey && !e.shiftKey && ctx.working) return 'interrupt';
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

/** The most rows the `/` menu shows; the rest are counted in its last row (CU-10). */
export const SLASH_LIMIT = 200;

/** Commands matching the query: prefix matches first, then the rest, both by name. */
export function slashMatches(commands: readonly string[], query: string, limit = SLASH_LIMIT): string[] {
  return slashMenu(commands, query, limit).matches;
}

/**
 * The `/` menu for a query: at most `limit` matches, and how many more there are (shown as
 * "N more, keep typing", never cut silently, CU-10).
 */
export function slashMenu(
  commands: readonly string[],
  query: string,
  limit = SLASH_LIMIT,
): { matches: string[]; more: number } {
  const q = query.toLowerCase();
  const names = [...new Set(commands.map((c) => c.replace(/^\//u, '')).filter(Boolean))];
  const starts = names.filter((n) => n.toLowerCase().startsWith(q)).sort((a, b) => a.localeCompare(b));
  const contains = names
    .filter((n) => !n.toLowerCase().startsWith(q) && n.toLowerCase().includes(q))
    .sort((a, b) => a.localeCompare(b));
  const all = [...starts, ...contains];
  return { matches: all.slice(0, limit), more: Math.max(0, all.length - limit) };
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

/** What a paste in the composer does (CU-17). */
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

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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
 * CLI reports as it reported it (bugs-reported E6), never as "Manual".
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

export { EFFORTS, PERMISSION_MODES };
