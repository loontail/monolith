// What the header and the file popover say of a file: its folder, and the
// facts of a text or of what a preview shows. Pure over plain data.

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
  if (cursor.ranges > 1) return i18n.t('file.pop.selections', { count: cursor.ranges });
  const at = { line: cursor.line, col: cursor.col };
  return cursor.selected > 0
    ? i18n.t('file.pop.atSelected', { ...at, count: cursor.selected })
    : i18n.t('file.pop.at', at);
}

/** "Rust", "Plain text", "Rust, no highlighting" (a text too large for it). */
export function languageText(language: string | null, plain: boolean): string {
  if (language === null) return i18n.t('file.pop.plain');
  return plain ? i18n.t('file.pop.noColours', { language }) : language;
}

/** "4 spaces", "Tabs, 4". */
export function indentText(indent: Indentation): string {
  return i18n.t(indent.tabs ? 'file.pop.tabs' : 'file.pop.spaces', { size: indent.size });
}

/** "UTF-8 with BOM", "windows-1251, guessed". */
export function encodingText(meta: Pick<TextMeta, 'encoding' | 'bom' | 'source'>): string {
  if (meta.bom) return i18n.t('file.pop.bom', { encoding: meta.encoding });
  if (meta.source === 'guess') return i18n.t('file.pop.guessed', { encoding: meta.encoding });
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
  return kind === 'mixed' ? i18n.t('file.pop.mixed') : kind.toUpperCase();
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

const SERVER: Readonly<Record<ServerStatus, MessageKey | null>> = {
  starting: 'file.pop.server.starting',
  restarting: 'file.pop.server.starting',
  running: null,
  crashed: 'file.pop.server.stopped',
  failed: 'file.pop.server.stopped',
  stopped: 'file.pop.server.stopped',
};

/**
 * The popover's Language server row: the server's name only while it runs, else Starting,
 * Stopped, Off, Not installed or Folder is not trusted. `language` is what Settings says of the file's
 * language; no row without it.
 */
export function serverRowText(
  language: { state: string; on: boolean } | null,
  served: FolderState | null,
): string | null {
  if (!language) return null;
  if (language.state === 'notInstalled' || served?.kind === 'notConfigured')
    return i18n.t('file.pop.server.missing');
  if (!language.on || served?.kind === 'off') return i18n.t('file.pop.server.off');
  switch (served?.kind) {
    case undefined:
      return null;
    case 'server': {
      const key = SERVER[served.server.status];
      return key ? i18n.t(key) : served.server.name;
    }
    case 'checking':
      return i18n.t('file.pop.server.starting');
    case 'untrusted':
      return i18n.t('file.pop.server.untrusted');
    // Waiting for the Review (the row's action), or a Start that failed: it is not running.
    default:
      return i18n.t('file.pop.server.stopped');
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
