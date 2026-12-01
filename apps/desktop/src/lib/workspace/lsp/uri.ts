// `file:` URIs for this system's paths. On Windows Monolith sends `file:///C:/dir/a%20b.rs`, and
// servers answer in their own spelling (`file:///c%3A/dir/a%20b.rs` from VS Code-style servers,
// other cases, `\\server\share` as `file://server/share`); on macOS and Linux a path is
// `/dir/a b.rs` and its URI `file:///dir/a%20b.rs`. Every comparison goes through `uriKey`: the
// decoded path in the system's spelling, lowercased where paths are told apart without case
// (Windows, and macOS, whose volumes are case-insensitive by default). Which root a path belongs
// to, and whether it may be opened at all, is the core's guard (`fs_resolve`); nothing here
// decides access.

import { currentOs } from '$lib/platform';

const onWindows = (): boolean => currentOs() === 'windows';
const foldsCase = (): boolean => currentOs() !== 'linux';
const fold = (path: string): string => (foldsCase() ? path.toLowerCase() : path);
const separator = (): string => (onWindows() ? '\\' : '/');

/** `C:\dir\a b.rs` (or `\\server\share\x`), or `/dir/a b.rs` off Windows, as a `file:` URI. */
export function fileUri(path: string): string {
  const encode = (parts: string[]) => parts.map((p) => encodeURIComponent(p)).join('/');
  // An absolute Unix path starts with its separator: the first part is empty.
  if (!onWindows()) return `file://${encode(path.split('/'))}`;
  const unc = /^\\\\([^\\]+)\\(.*)$/u.exec(path);
  if (unc) return `file://${unc[1]}/${encode((unc[2] ?? '').split('\\'))}`;
  const parts = path.split(/[\\/]/u);
  const drive = /^[A-Za-z]:$/u.test(parts[0] ?? '') ? `${(parts.shift() ?? '').toUpperCase()}/` : '';
  return `file:///${drive}${encode(parts)}`;
}

/** This system's path of a `file:` URI in any common spelling, or null for other schemes. */
export function uriPath(uri: string): string | null {
  const m = /^file:\/\/([^/]*)(\/.*)?$/iu.exec(uri);
  if (!m) return null;
  let path: string;
  try {
    path = decodeURIComponent(m[2] ?? '/');
  } catch {
    return null;
  }
  const host = m[1] ?? '';
  const remote = host !== '' && host.toLowerCase() !== 'localhost';
  // Off Windows a file on another computer has no path here.
  if (!onWindows()) return remote ? null : path;
  if (remote) return `\\\\${host}${path.replaceAll('/', '\\')}`;
  // `/C:/x` or `/c:/x` (the colon was `%3A`).
  const drive = /^\/([A-Za-z]):(\/.*)?$/u.exec(path);
  if (drive) return `${(drive[1] ?? '').toUpperCase()}:${(drive[2] ?? '\\').replaceAll('/', '\\')}`;
  return path.replaceAll('/', '\\');
}

/** What two URIs naming the same file share. */
export function uriKey(uri: string): string {
  const path = uriPath(uri);
  if (path === null) return uri;
  return fold(onWindows() ? path.replace(/\\+$/u, '') : path.replace(/(?<=.)\/+$/u, ''));
}

/** `base` joined with a root-relative `rel` (`/`-separated), as the system shows it. */
export function joinPath(base: string, rel: string): string {
  if (!rel) return base;
  const tail = onWindows() ? rel.replaceAll('/', '\\') : rel;
  return `${base.replace(/[\\/]+$/u, '')}${separator()}${tail}`;
}

/** `child` lies in (or is) the folder `folder` (by path keys). */
export function within(folder: string, child: string): boolean {
  const f = fold(folder.replace(/[\\/]+$/u, ''));
  const c = fold(child);
  return c === f || c.startsWith(`${f}${separator()}`);
}
