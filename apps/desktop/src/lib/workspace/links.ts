// Paths in a chat as links (W3-13 phase B, docs/design/ide-layout.md §7). A tool row's file
// and an inline code span that names a file open a tab. A candidate becomes a target only
// through the core: `fs_resolve` maps it into the chat's roots (paths outside them stay
// text), `fs_stat` checks that it exists. A relative path the chat's folder does not hold
// may still name a file the chat read or edited, when exactly one of those ends with it.

import type { RootInfo, WsScope } from '$lib/ipc/bindings';
import type { TabTarget } from '$lib/layout/tabs';
import type { WorkspaceApi } from './index';

/** Extensions a code span must end in to look like a file (a dotted name like `self.size` must not). */
const EXTENSIONS = new Set(
  (
    'rs ts tsx js jsx mjs cjs svelte vue md mdx txt json jsonc toml yaml yml lock ini cfg conf xml html htm ' +
    'css scss less py pyi go java kt kts c h cc cpp hpp cs fs swift rb php sh bash zsh ps1 psm1 psd1 bat cmd sql ' +
    'proto graphql gql csv tsv log env example sample png jpg jpeg gif webp svg pdf ipynb gradle cmake mk'
  ).split(' '),
);
const NAMES = new Set([
  'Dockerfile',
  'Makefile',
  'Justfile',
  'LICENSE',
  'README',
  'CHANGELOG',
  '.gitignore',
  '.gitattributes',
  '.editorconfig',
  '.env',
]);

export interface PathCandidate {
  /** The path as written, without its `:line[:col]`. */
  path: string;
  line: number | null;
}

/** A span's text as a path candidate, or null (a URL, a word, a dotted name). */
export function pathCandidate(text: string): PathCandidate | null {
  const raw = text.trim().replace(/^["'`]|["'`]$/gu, '');
  if (!raw || raw.length > 400 || raw.includes('://') || /[\n<>|*?]/u.test(raw)) return null;
  const m = /^(.*?)(?::(\d+))?(?::\d+)?$/u.exec(raw);
  const path = m?.[1] ?? raw;
  const line = m?.[2] ? Number(m[2]) : null;
  const absolute = /^[A-Za-z]:[\\/]/u.test(path);
  // Spaces only in absolute Windows paths ("C:\Program Files\…").
  if (!absolute && /\s/u.test(path)) return null;
  const name = path.split(/[\\/]/u).pop() ?? '';
  if (!name) return null;
  if (NAMES.has(name)) return { path, line };
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  if (!/^[a-z][a-z0-9]{0,9}$/u.test(ext) || !EXTENSIONS.has(ext)) return null;
  return { path, line };
}

const norm = (p: string) => p.replaceAll('\\', '/').replace(/^\.\//u, '').toLowerCase();

/** The one path among `known` that ends with `path` (at a folder boundary), or null. */
export function suffixMatch(path: string, known: readonly string[]): string | null {
  const want = norm(path);
  if (!want) return null;
  const hits = [...new Set(known.filter((k) => norm(k) === want || norm(k).endsWith(`/${want}`)))];
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

/** File paths the chat's tools named (Read, Edit, Write, NotebookEdit and the like). */
export function touchedPaths(inputs: Iterable<unknown>): string[] {
  const out = new Set<string>();
  for (const input of inputs) {
    if (!input || typeof input !== 'object') continue;
    const fields = input as Record<string, unknown>;
    for (const key of ['file_path', 'notebook_path', 'path'])
      if (typeof fields[key] === 'string' && pathCandidate(fields[key] as string))
        out.add(fields[key] as string);
  }
  return [...out];
}

export interface Resolved {
  target: TabTarget;
  isDir: boolean;
  /** The root's folder plus the path, for the hover card. */
  display: string;
}

/**
 * Resolves `path` in `scope` through the core: the path itself, else the one file the chat
 * touched that ends with it. Null when nothing in the roots exists there.
 */
export async function resolvePath(
  ws: WorkspaceApi,
  scope: WsScope,
  path: string,
  touched: readonly string[],
): Promise<Resolved | null> {
  let roots: RootInfo[];
  try {
    const listed = await ws.wsRoots(scope);
    if (listed.status !== 'ok') return null;
    roots = listed.data;
  } catch {
    return null;
  }
  const attempt = async (candidate: string): Promise<Resolved | null> => {
    try {
      const mapped = await ws.fsResolve(scope, [candidate]);
      const hit = mapped.status === 'ok' ? mapped.data[0] : null;
      if (!hit) return null;
      const root = roots.find((r) => r.id === hit.root);
      if (!root) return null;
      const stat = await ws.fsStat(hit.root, [hit.path]);
      if (stat.status !== 'ok' || !stat.data[0]?.stat) return null;
      const sep = root.path.endsWith('\\') ? '' : '\\';
      return {
        target: { scope, base: root.path, path: hit.path },
        isDir: hit.isDir,
        display: hit.path ? `${root.path}${sep}${hit.path.replaceAll('/', '\\')}` : root.path,
      };
    } catch {
      return null;
    }
  };
  const direct = await attempt(path);
  if (direct) return direct;
  const suffix = suffixMatch(path, touched);
  return suffix && suffix !== path ? attempt(suffix) : null;
}
