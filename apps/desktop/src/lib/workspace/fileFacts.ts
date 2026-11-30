// What the header, the file popover and the status line under a text say of a file: its folder,
// the facts of a text, and what a preview shows. Pure over plain data.

import type { MarkState } from '$lib/components/ui';
import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
import type { FileKind, RootInfo, TextMeta } from '$lib/ipc/bindings';
import type { TabTarget } from '$lib/layout/strip';
import type { EolKind } from './eol';
import type { Indentation } from './indent';
import type { FolderState } from './lsp/clients.svelte';
import type { CursorInfo } from './store.svelte';

/** One row of the file popover that a preview's viewer knows: "Dimensions" "1920 × 1080". */
export interface ViewerFact {
  key: MessageKey;
  value: string;
}

/**
 * What a preview's viewer puts in its tab's header: quiet words after the folders (an archive's
 * format, files and sizes), a badge ("Read-only"), and one button with a menu of more ways.
 */
export interface ViewerHead {
  text: string;
  badge: string | null;
  action: {
    label: string;
    busy: boolean;
    onclick: () => void;
    /** The menu beside it: its name, and its items. */
    moreLabel: string;
    more: readonly { label: string; onclick: () => void }[];
  } | null;
}

/** The folder a file is in, as its header names it: relative to its root. */
export function folderOf(target: TabTarget, root: Pick<RootInfo, 'kind' | 'name'> | null): string {
  // A picked file is its own root: the whole folder.
  if (target.path === '') return target.base.replace(/[\\/][^\\/]*$/u, '');
  const folder = target.path.split('/').slice(0, -1).join('/');
  // The project's own folder goes without saying.
  if (!root || root.kind === 'project') return folder;
  return folder === '' ? root.name : `${root.name}/${folder}`;
}

/** A folder of the header's path: its name, and its path in the root ("" is the root itself). */
export interface Crumb {
  name: string;
  path: string;
}

/** The folders a file is in, as the header names them; none for a file that is its own root. */
export function crumbsOf(target: TabTarget, root: Pick<RootInfo, 'kind' | 'name'> | null): Crumb[] {
  if (target.path === '') return [];
  const parts = target.path.split('/').slice(0, -1);
  const crumbs = parts.map((name, i) => ({ name, path: parts.slice(0, i + 1).join('/') }));
  // The project's own folder goes without saying.
  return !root || root.kind === 'project' ? crumbs : [{ name: root.name, path: '' }, ...crumbs];
}

/** The path in its root, as the system spells it; null: it has none. */
export function relativeOf(target: TabTarget): string | null {
  if (target.path === '') return null;
  return target.base.includes('/') && !target.base.includes('\\')
    ? target.path
    : target.path.replaceAll('/', '\\');
}

/** "Ln 91, Col 9, 24 selected". */
export function positionText(cursor: CursorInfo): string {
  if (cursor.ranges > 1) return i18n.t('file.status.selections', { count: cursor.ranges });
  const at = { line: cursor.line, col: cursor.col };
  return cursor.selected > 0
    ? i18n.t('file.status.atSelected', { ...at, count: cursor.selected })
    : i18n.t('file.status.at', at);
}

/** What colours a text: the grammar the editor has for it, the one its name chose, and its band. */
export interface Highlighting {
  language: string | null;
  autoLanguage: string | null;
  band: 'full' | 'plain';
}

/**
 * The status line's language: the file's own while the grammar its name chose colours it, also where
 * another language's stands in ("Svelte", coloured as HTML); the grammar the user picked for the tab
 * otherwise. "Plain text"; "Rust, no highlighting" for a text too large to be coloured.
 */
export function languageText(text: Highlighting, standIn: string | null): string {
  const name = (text.language === text.autoLanguage ? standIn : null) ?? text.language;
  if (name === null) return i18n.t('file.status.plain');
  return text.band === 'plain' ? i18n.t('file.status.noColours', { language: name }) : name;
}

/** The line under the grammar its name chose, in Highlight as: why it is that one. */
export const autoText = (standIn: string | null): string =>
  standIn ? i18n.t('file.status.autoStandIn', { language: standIn }) : i18n.t('file.status.auto');

/** "Spaces: 4", "Tabs: 4". */
export function indentText(indent: Indentation): string {
  return i18n.t(indent.tabs ? 'file.status.tabs' : 'file.status.spaces', { size: indent.size });
}

/** "UTF-8 with BOM", "windows-1251, guessed". */
export function encodingText(meta: Pick<TextMeta, 'encoding' | 'bom' | 'source'>): string {
  if (meta.bom) return i18n.t('file.status.bom', { encoding: meta.encoding });
  if (meta.source === 'guess') return i18n.t('file.status.guessed', { encoding: meta.encoding });
  return meta.encoding;
}

/**
 * The encoding a file is read in again (Reload from disk, a change on disk, Blame): the one the user
 * chose for it (Reopen with, Save with); null: what the core guesses.
 */
export const chosenEncoding = (meta: Pick<TextMeta, 'encoding' | 'source'> | null): string | null =>
  meta?.source === 'requested' ? meta.encoding : null;

/** "LF", "CRLF", "Mixed". */
export function breaksText(kind: EolKind | 'mixed'): string {
  return kind === 'mixed' ? i18n.t('file.status.mixed') : kind.toUpperCase();
}

const KINDS: Readonly<Record<FileKind, MessageKey>> = {
  code: 'file.kind.text',
  text: 'file.kind.text',
  markdown: 'file.kind.markdown',
  notebook: 'file.kind.notebook',
  image: 'file.kind.image',
  video: 'file.kind.video',
  audio: 'file.kind.audio',
  pdf: 'file.kind.pdf',
  table: 'file.kind.table',
  document: 'file.kind.document',
  archive: 'file.kind.archive',
  font: 'file.kind.font',
  model3d: 'file.kind.model',
  binary: 'file.kind.bytes',
};

/** "Image", "Archive". */
export const kindText = (kind: FileKind): string => i18n.t(KINDS[kind]);

type ServerStatus = Extract<FolderState, { kind: 'server' }>['server']['status'];

/** What the status line shows of a text's language server, beside its name. */
export interface ServerFact {
  /** A spinner while it starts, green while it runs, red where it stopped by itself. */
  mark: MarkState;
  /** "Running", "Starting", "Stopped", "Off", "Not installed", "Folder is not trusted". */
  state: string;
}

const SERVER: Readonly<Record<ServerStatus, readonly [MarkState, MessageKey]>> = {
  starting: ['working', 'file.status.server.starting'],
  restarting: ['working', 'file.status.server.starting'],
  running: ['done', 'file.status.server.running'],
  crashed: ['failed', 'file.status.server.stopped'],
  failed: ['failed', 'file.status.server.stopped'],
  stopped: ['stopped', 'file.status.server.stopped'],
};

const fact = (mark: MarkState, key: MessageKey): ServerFact => ({ mark, state: i18n.t(key) });

/**
 * The state of the file's language server. `language` is what Settings says of the file's language;
 * nothing without it, nor before the server of the file's folder was looked at.
 */
export function serverFact(
  language: { state: string; on: boolean } | null,
  served: FolderState | null,
): ServerFact | null {
  if (!language) return null;
  if (language.state === 'notInstalled' || served?.kind === 'notConfigured')
    return fact('available', 'file.status.server.missing');
  if (!language.on || served?.kind === 'off') return fact('off', 'file.status.server.off');
  switch (served?.kind) {
    case undefined:
      return null;
    case 'server': {
      const [mark, key] = SERVER[served.server.status];
      return fact(mark, key);
    }
    case 'checking':
      return fact('working', 'file.status.server.starting');
    case 'untrusted':
      return fact('needsYou', 'file.status.server.untrusted');
    // It waits for the Review its strip asks for: it never ran.
    case 'needsReview':
      return fact('needsYou', 'file.status.server.stopped');
    // A Start that failed.
    default:
      return fact('failed', 'file.status.server.stopped');
  }
}

/** The encodings a text can be read and saved in: their names and what they are for. */
export const ENCODINGS: readonly (readonly [id: string, label: MessageKey])[] = [
  ['UTF-8', 'file.encoding.utf8'],
  ['UTF-16LE', 'file.encoding.utf16le'],
  ['UTF-16BE', 'file.encoding.utf16be'],
  ['windows-1251', 'file.encoding.windows1251'],
  ['IBM866', 'file.encoding.ibm866'],
  ['KOI8-R', 'file.encoding.koi8r'],
  ['windows-1252', 'file.encoding.windows1252'],
  ['ISO-8859-2', 'file.encoding.iso88592'],
  ['windows-1250', 'file.encoding.windows1250'],
  ['ISO-8859-7', 'file.encoding.iso88597'],
  ['windows-1254', 'file.encoding.windows1254'],
  ['Shift_JIS', 'file.encoding.shiftJis'],
  ['EUC-KR', 'file.encoding.eucKr'],
  ['GBK', 'file.encoding.gbk'],
  ['Big5', 'file.encoding.big5'],
];
