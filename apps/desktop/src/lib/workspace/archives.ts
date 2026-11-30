// Archives on this side: the names a new archive gets, an archive's figures and what to look at
// first, the README it carries, the entries a dragged part of its tree stands for, where its
// entries may move inside it and where a path is after such changes, and the formats Compress
// offers. Plain data in and out (tested without a page); the work is the core's.

import type { ArchiveEdit, ArchiveEntry, ArchiveFormat, ArchiveWrite, CreateFormat } from '$lib/ipc/bindings';
import type { MessageKey } from '$lib/i18n/en';
import type { ArchiveNode } from './previewData';

/** The formats Compress offers, each with where it opens. */
export const CREATE_FORMATS: readonly { format: CreateFormat; ext: string; hint: MessageKey }[] = [
  { format: 'zip', ext: 'zip', hint: 'files.archive.hint.zip' },
  { format: 'tarGz', ext: 'tar.gz', hint: 'files.archive.hint.tarGz' },
  { format: 'sevenZ', ext: '7z', hint: 'files.archive.hint.sevenZ' },
  { format: 'tarZst', ext: 'tar.zst', hint: 'files.archive.hint.tarZst' },
];

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const parentOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/**
 * What a new archive of `paths` is called before its extension, as the core names it: one file
 * without its extension, one folder by its name, several by the folder they are in (the root's
 * name at the top). A taken name gets the next free number from the core.
 */
export function archiveStem(
  paths: readonly string[],
  isDir: (path: string) => boolean,
  rootName: string,
): string {
  const first = paths[0] ?? '';
  if (paths.length === 1) {
    const own = nameOf(first);
    const dot = own.lastIndexOf('.');
    return !isDir(first) && dot > 0 ? own.slice(0, dot) : own;
  }
  const place = parentOf(first);
  return place ? nameOf(place) : rootName;
}

/** The format's name as the header shows it. */
export function formatLabel(format: ArchiveFormat): string {
  const words: Record<ArchiveFormat, string> = {
    zip: 'ZIP',
    tar: 'TAR',
    tarGz: 'TAR.GZ',
    tarXz: 'TAR.XZ',
    tarZst: 'TAR.ZST',
    sevenZ: '7Z',
    gz: 'GZ',
    xz: 'XZ',
    zst: 'ZST',
  };
  return words[format];
}

/** The archive takes new entries (dropped files, Replace). */
export const writable = (write: ArchiveWrite): boolean => write === 'inPlace' || write === 'rewrite';

/** Files, and folders (those the paths imply too). */
export function archiveCounts(entries: readonly ArchiveEntry[]): { files: number; folders: number } {
  const folders = new Set<string>();
  let files = 0;
  for (const e of entries) {
    const path = e.path.replace(/\/+$/u, '');
    if (!path) continue;
    if (e.isDir) folders.add(path);
    else files += 1;
    for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1))
      folders.add(path.slice(0, at));
  }
  return { files, folders: folders.size };
}

/** An entry that unpacks to far more than it takes up (the core's rule). */
export const isBomb = (e: ArchiveEntry): boolean =>
  e.packed > 0 && e.size > 10 * 1024 * 1024 && e.size / e.packed > 200;

export type Warning =
  | { kind: 'unsafe'; path: string }
  | { kind: 'large'; path: string; size: number; packed: number }
  | { kind: 'encrypted'; path: string }
  | { kind: 'link'; path: string; target: string };

/** What to look at before extracting: unsafe paths, bombs, entries with a password, links. */
export function lookFirst(entries: readonly ArchiveEntry[], limit = 8): Warning[] {
  const out: Warning[] = [];
  for (const e of entries) {
    if (e.unsafePath) out.push({ kind: 'unsafe', path: e.path });
    else if (isBomb(e)) out.push({ kind: 'large', path: e.path, size: e.size, packed: e.packed });
    else if (e.encrypted && !e.previewable) out.push({ kind: 'encrypted', path: e.path });
    else if (e.link !== null && e.link !== undefined)
      out.push({ kind: 'link', path: e.path, target: e.link });
  }
  const order = { unsafe: 0, large: 1, encrypted: 2, link: 3 };
  return out.sort((a, b) => order[a.kind] - order[b.kind]).slice(0, limit);
}

/** The newest entry's time. */
export function newest(entries: readonly ArchiveEntry[]): number | null {
  let best: number | null = null;
  for (const e of entries)
    if (e.mtimeMs !== null && e.mtimeMs !== undefined && (best === null || e.mtimeMs > best))
      best = e.mtimeMs;
  return best;
}

const README = /^readme(\.(md|markdown|txt|rst))?$/iu;

/** The archive's README: at its top, or in its one top folder. */
export function readmeOf(entries: readonly ArchiveEntry[]): ArchiveEntry | null {
  const files = entries.filter((e) => !e.isDir && e.previewable && !e.unsafePath);
  const top = files.find((e) => !e.path.includes('/') && README.test(e.path));
  if (top) return top;
  const tops = new Set(entries.map((e) => e.path.split('/')[0]));
  if (tops.size !== 1) return null;
  return files.find((e) => e.path.split('/').length === 2 && README.test(nameOf(e.path))) ?? null;
}

/** The folder all of `paths` are in (their common parent). */
export function commonFolder(paths: readonly string[]): string {
  if (paths.length === 0) return '';
  let parts = parentOf(paths[0] ?? '')
    .split('/')
    .filter(Boolean);
  for (const p of paths.slice(1)) {
    const other = parentOf(p).split('/').filter(Boolean);
    let n = 0;
    while (n < parts.length && n < other.length && parts[n] === other[n]) n += 1;
    parts = parts.slice(0, n);
  }
  return parts.join('/');
}

/**
 * What dragged rows of an archive's tree stand for: the entries (a folder's, empty folders among
 * them, by their path), and the folder part of their names left off.
 */
export function dragPick(
  nodes: readonly ArchiveNode[],
  entries: readonly ArchiveEntry[],
): { entries: number[]; strip: string; names: string[] } {
  const picked = new Set<number>();
  for (const node of nodes) {
    if (node.entry) {
      picked.add(node.entry.index);
      continue;
    }
    const prefix = `${node.path}/`;
    for (const e of entries) {
      const path = e.path.replace(/\/+$/u, '');
      if (path === node.path || path.startsWith(prefix)) picked.add(e.index);
    }
  }
  return {
    entries: [...picked].sort((a, b) => a - b),
    strip: commonFolder(nodes.map((n) => n.path)),
    names: nodes.map((n) => n.name),
  };
}

/**
 * Whether entries at `paths` may move into `folder` of their own archive ("" its top): never into
 * themselves, below themselves, or where they are. Names compare exactly, as archives store them.
 */
export function canMoveWithin(paths: readonly string[], folder: string): boolean {
  return (
    paths.length > 0 &&
    paths.every((p) => folder !== p && !folder.startsWith(`${p}/`) && parentOf(p) !== folder)
  );
}

/** The paths no other one of them holds (moving or deleting a folder takes what is in it). */
export function topmostIn(paths: readonly string[]): string[] {
  const all = [...new Set(paths)];
  return all.filter((p) => !all.some((q) => q !== p && p.startsWith(`${q}/`)));
}

/**
 * Where `path` is after `edits` were made in its archive (a moved or renamed folder takes what it
 * holds with it), or null when it went.
 */
export function afterEdits(path: string, edits: readonly ArchiveEdit[]): string | null {
  let at: string | null = path;
  const shift = (from: string, to: string) => {
    if (at === from) at = to;
    else if (at?.startsWith(`${from}/`)) at = to + at.slice(from.length);
  };
  for (const e of edits) {
    if (at === null) break;
    if (e.kind === 'move') for (const p of e.paths) shift(p, e.into ? `${e.into}/${nameOf(p)}` : nameOf(p));
    else if (e.kind === 'rename') shift(e.path, parentOf(e.path) ? `${parentOf(e.path)}/${e.name}` : e.name);
    else if (e.kind === 'delete' && e.paths.some((p) => at === p || at?.startsWith(`${p}/`))) at = null;
  }
  return at;
}

/** "src and README.md", "src, lib and 3 more". */
export function namesWords(names: readonly string[], and: string, more: (n: number) => string): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} ${and} ${names[1]}`;
  return `${names.slice(0, 2).join(', ')} ${and} ${more(names.length - 2)}`;
}
