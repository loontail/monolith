// `file:` URIs for Windows paths (W4-10). Monolith sends `file:///C:/dir/a%20b.rs`; servers
// answer in their own spelling (`file:///c%3A/dir/a%20b.rs` from VS Code-style servers, other
// cases, `\\server\share` as `file://server/share`). Every comparison goes through `uriKey`:
// the decoded path, with `\`, lowercased (Windows paths are case-insensitive). Which root a
// path belongs to, and whether it may be opened at all, is the core's guard (`fs_resolve`);
// nothing here decides access.

/** `C:\dir\a b.rs` (or `\\server\share\x`) as a `file:` URI. */
export function fileUri(path: string): string {
  const unc = /^\\\\([^\\]+)\\(.*)$/u.exec(path);
  const encode = (parts: string[]) => parts.map((p) => encodeURIComponent(p)).join('/');
  if (unc) return `file://${unc[1]}/${encode((unc[2] ?? '').split('\\'))}`;
  const parts = path.split(/[\\/]/u);
  const drive = /^[A-Za-z]:$/u.test(parts[0] ?? '') ? `${(parts.shift() ?? '').toUpperCase()}/` : '';
  return `file:///${drive}${encode(parts)}`;
}

/** The Windows path of a `file:` URI in any common spelling, or null for other schemes. */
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
  if (host && host.toLowerCase() !== 'localhost') return `\\\\${host}${path.replaceAll('/', '\\')}`;
  // `/C:/x` or `/c:/x` (the colon was `%3A`).
  const drive = /^\/([A-Za-z]):(\/.*)?$/u.exec(path);
  if (drive) return `${(drive[1] ?? '').toUpperCase()}:${(drive[2] ?? '\\').replaceAll('/', '\\')}`;
  return path.replaceAll('/', '\\');
}

/** What two URIs naming the same file share. */
export function uriKey(uri: string): string {
  const path = uriPath(uri);
  return path === null ? uri : path.replace(/\\+$/u, '').toLowerCase();
}

/** `base` joined with a root-relative `rel` (`/`-separated), as Windows shows it. */
export function joinWin(base: string, rel: string): string {
  if (!rel) return base;
  return `${base.replace(/[\\/]+$/u, '')}\\${rel.replaceAll('/', '\\')}`;
}

/** `child` lies in (or is) the folder `folder` (by path keys). */
export function within(folder: string, child: string): boolean {
  const f = folder.replace(/[\\/]+$/u, '').toLowerCase();
  const c = child.toLowerCase();
  return c === f || c.startsWith(`${f}\\`);
}
