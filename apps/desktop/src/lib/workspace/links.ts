// Paths in a chat as links. A tool row's file
// and an inline code span that names a file open a tab. A candidate becomes a target only
// through the core: `fs_resolve` maps it into the chat's roots (paths outside them stay
// text), `fs_stat` checks that it exists. A relative path the chat's folder does not hold
// may still name a file the chat read or edited, when exactly one of those ends with it.
//
// A chat resolves its paths in batches (`createResolver`: one `fs_resolve` per
// batch, one `fs_stat` per root), so a span is drawn as a link only once the core said
// where it is; UNC and device paths are never candidates; tool output is split into text,
// URLs (the link dialog) and path candidates (`textLinks`).

import type { FsStat, RootInfo, WsScope } from '$lib/ipc/bindings';
import type { TabTarget } from '$lib/layout/strip';
import type { WorkspaceApi } from './index';

/** Extensions a code span must end in to look like a file (a dotted name like `self.size` must not). */
const EXTENSIONS = new Set(
  (
    'rs ts tsx js jsx mjs cjs svelte vue md mdx txt json jsonc jsonl ndjson toml yaml yml lock ini cfg conf xml html htm ' +
    'css scss less py pyi go java kt kts c h cc cpp hpp cs fs swift rb php sh bash zsh ps1 psm1 psd1 bat cmd sql ' +
    'proto graphql gql csv tsv log env example sample png jpg jpeg gif webp avif bmp ico svg pdf ipynb gradle cmake mk ' +
    'bin dat wasm exe dll zip ' +
    'xlsx xlsm xlsb xls ods docx docm doc odt rtf pptx pptm ppt odp epub parquet sqlite sqlite3 db ' +
    'jar whl nupkg vsix tar tgz gz xz txz zst 7z ttf otf ttc woff woff2 tif tiff tga dds qoi ppm hdr exr psd jxl heic ' +
    'mp4 webm mov mkv mp3 wav ogg flac m4a opus ' +
    // 3D and CAD
    'glb gltf vrm obj mtl stl ply fbx 3mf step stp iges igs brep brp fcstd fcstd1 fcbak dwg sldprt sldasm slddrw ' +
    'ipt iam f3d 3dm'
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

/** A UNC, device or extended-length path: never a link (opening one may reach another machine). */
export function isUnc(path: string): boolean {
  return /^(?:[\\/]{2}|\\\?\?\\)/u.test(path.trim());
}

/** A span's text as a path candidate, or null (a URL, a word, a dotted name, a share). */
export function pathCandidate(text: string): PathCandidate | null {
  const raw = text.trim().replace(/^["'`]|["'`]$/gu, '');
  if (!raw || raw.length > 400 || raw.includes('://') || /[\n<>|*?]/u.test(raw)) return null;
  if (isUnc(raw)) return null;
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
  if (!EXTENSIONS.has(ext)) return null;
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
  /** The root the path is in (its `monolith-fs` addresses). */
  root: RootInfo;
  /** What `fs_stat` said (kind, size, type); null in older callers' fakes. */
  stat: FsStat | null;
}

const MAX_BATCH = 512;

function chunks<T>(list: readonly T[], size = MAX_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * Resolves many paths of one scope: one `ws_roots`, `fs_resolve` in batches of 512, then
 * one `fs_stat` per root. A path outside the roots, missing or refused is null.
 */
export async function resolveMany(
  ws: WorkspaceApi,
  scope: WsScope,
  paths: readonly string[],
): Promise<Map<string, Resolved | null>> {
  const out = new Map<string, Resolved | null>(paths.map((p) => [p, null]));
  const unique = [...new Set(paths)].filter((p) => !isUnc(p));
  if (unique.length === 0) return out;
  let roots: RootInfo[];
  try {
    const listed = await ws.wsRoots(scope);
    if (listed.status !== 'ok') return out;
    roots = listed.data;
  } catch {
    return out;
  }
  const hits: { path: string; root: RootInfo; rel: string; isDir: boolean }[] = [];
  for (const batch of chunks(unique)) {
    try {
      const mapped = await ws.fsResolve(scope, batch);
      if (mapped.status !== 'ok') continue;
      batch.forEach((path, i) => {
        const hit = mapped.data[i];
        const root = hit ? roots.find((r) => r.id === hit.root) : null;
        if (hit && root) hits.push({ path, root, rel: hit.path, isDir: hit.isDir });
      });
    } catch {
      // This batch stays text.
    }
  }
  const byRoot = new Map<string, typeof hits>();
  for (const hit of hits) byRoot.set(hit.root.id, [...(byRoot.get(hit.root.id) ?? []), hit]);
  for (const group of byRoot.values()) {
    for (const batch of chunks(group)) {
      const root = batch[0]?.root;
      if (!root) continue;
      try {
        const stats = await ws.fsStat(root.id, [...new Set(batch.map((h) => h.rel))]);
        if (stats.status !== 'ok') continue;
        const rels = [...new Set(batch.map((h) => h.rel))];
        for (const hit of batch) {
          const item = stats.data[rels.indexOf(hit.rel)];
          if (!item?.stat) continue;
          const sep = root.path.endsWith('\\') ? '' : '\\';
          out.set(hit.path, {
            target: { scope, base: root.path, path: hit.rel },
            isDir: hit.isDir,
            display: hit.rel ? `${root.path}${sep}${hit.rel.replaceAll('/', '\\')}` : root.path,
            root,
            stat: (item.stat as FsStat | undefined) ?? null,
          });
        }
      } catch {
        // Unknown: stays text.
      }
    }
  }
  return out;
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
  const direct = (await resolveMany(ws, scope, [path])).get(path) ?? null;
  if (direct) return direct;
  const suffix = suffixMatch(path, touched);
  return suffix && suffix !== path ? ((await resolveMany(ws, scope, [suffix])).get(suffix) ?? null) : null;
}

/** How long a path the core did not find stays unresolved before it is asked again. */
export const MISS_TTL_MS = 5_000;

export interface Resolver {
  /** The file `path` names, batched with the other calls of this tick; null when none. */
  resolve(path: string): Promise<Resolved | null>;
  /** The answer already known, without asking (undefined: not asked yet). */
  peek(path: string): Resolved | null | undefined;
}

/**
 * A chat's resolver: the calls of one tick go to the core together, answers are kept, and
 * a path that was not found is asked again after MISS_TTL_MS (a file the chat writes
 * later). `touched` lists the files the chat's tools named, for the suffix fallback.
 */
export function createResolver(
  ws: WorkspaceApi,
  scope: WsScope,
  touched: () => readonly string[],
  now: () => number = Date.now,
): Resolver {
  const known = new Map<string, { value: Resolved | null; at: number }>();
  let queue = new Map<string, ((r: Resolved | null) => void)[]>();
  let scheduled = false;

  async function flush(): Promise<void> {
    scheduled = false;
    const batch = queue;
    queue = new Map();
    const paths = [...batch.keys()];
    const direct = await resolveMany(ws, scope, paths);
    const list = touched();
    const retry = new Map<string, string>();
    for (const path of paths) {
      if (direct.get(path)) continue;
      const suffix = suffixMatch(path, list);
      if (suffix && suffix !== path) retry.set(path, suffix);
    }
    const second = retry.size > 0 ? await resolveMany(ws, scope, [...retry.values()]) : new Map();
    for (const [path, waiters] of batch) {
      const value = direct.get(path) ?? (retry.has(path) ? (second.get(retry.get(path)) ?? null) : null);
      known.set(path, { value, at: now() });
      for (const done of waiters) done(value);
    }
  }

  function peek(path: string): Resolved | null | undefined {
    const hit = known.get(path);
    if (!hit) return undefined;
    if (hit.value === null && now() - hit.at > MISS_TTL_MS) return undefined;
    return hit.value;
  }

  return {
    peek,
    resolve(path) {
      const hit = peek(path);
      if (hit !== undefined) return Promise.resolve(hit);
      if (isUnc(path)) return Promise.resolve(null);
      return new Promise((done) => {
        queue.set(path, [...(queue.get(path) ?? []), done]);
        if (!scheduled) {
          scheduled = true;
          // One macrotask: the rows of one render share a batch.
          setTimeout(() => void flush(), 0);
        }
      });
    },
  };
}

/** A piece of tool output: plain text, an address (the link dialog) or a path candidate. */
export type TextLink =
  | { t: 'text'; text: string }
  | { t: 'url'; text: string; href: string }
  | { t: 'path'; text: string; path: string; line: number | null };

/** Output scanned for links at most (a long log stays plain past it). */
export const MAX_LINK_SCAN = 200_000;
/** Candidates per output at most. */
export const MAX_LINKS = 300;

const URL_RE = /https?:\/\/[^\s<>"'`]+/gu;
const TOKEN_RE = /[^\s"'`()[\]{}<>,;]+/gu;

function trimUrl(url: string): string {
  // Sentence punctuation after an address is not part of it.
  return url.replace(/[.,:;!?)\]}>]+$/u, '');
}

/**
 * Splits output into text, http(s) addresses and path candidates (`src/a.rs`, `a.rs:12`,
 * `C:\x\y.md`). Text past MAX_LINK_SCAN and candidates past MAX_LINKS stay text.
 */
export function textLinks(text: string): TextLink[] {
  const head = text.length > MAX_LINK_SCAN ? text.slice(0, MAX_LINK_SCAN) : text;
  const rest = text.length > MAX_LINK_SCAN ? text.slice(MAX_LINK_SCAN) : '';
  const out: TextLink[] = [];
  let at = 0;
  let count = 0;
  const pushText = (s: string) => {
    if (!s) return;
    const last = out.at(-1);
    if (last?.t === 'text') last.text += s;
    else out.push({ t: 'text', text: s });
  };
  const marks: { start: number; end: number; link: TextLink }[] = [];
  for (const m of head.matchAll(URL_RE)) {
    const href = trimUrl(m[0]);
    if (href.length < 10) continue;
    marks.push({ start: m.index, end: m.index + href.length, link: { t: 'url', text: href, href } });
  }
  for (const m of head.matchAll(TOKEN_RE)) {
    const start = m.index;
    const end = start + m[0].length;
    if (marks.some((k) => start < k.end && end > k.start)) continue;
    // Trailing sentence punctuation is not part of a path ("see a.rs."); a grep hit
    // (`src/a.rs:12:text`) links its `path:line` part.
    let token = m[0].replace(/[.:]+$/u, '');
    let c = pathCandidate(token);
    const hit = c ? null : /^((?:[A-Za-z]:)?[^:]+):(\d+)(?::\d+)?:/u.exec(m[0]);
    if (hit?.[1] && hit[2]) {
      token = `${hit[1]}:${hit[2]}`;
      c = pathCandidate(token);
    }
    if (!c) continue;
    marks.push({
      start,
      end: start + token.length,
      link: { t: 'path', text: token, path: c.path, line: c.line },
    });
  }
  marks.sort((a, b) => a.start - b.start);
  for (const mark of marks) {
    if (count >= MAX_LINKS) break;
    pushText(head.slice(at, mark.start));
    out.push(mark.link);
    at = mark.end;
    count++;
  }
  pushText(head.slice(at) + rest);
  return out;
}

/** Folder of a relative path in a root ("" for the root itself). */
export function parentOf(path: string): string {
  const at = path.lastIndexOf('/');
  return at < 0 ? '' : path.slice(0, at);
}

/**
 * A relative reference (`img/a.png`, `../b.svg`, `./c.gif`) joined to `folder` inside one
 * root, or null when it leaves the root, is absolute, has a scheme or a query, or names a
 * share. The guard still checks the result.
 */
export function joinInRoot(folder: string, ref: string): string | null {
  const raw = ref.trim();
  if (!raw || raw.length > 1000 || /^[A-Za-z][A-Za-z0-9+.-]*:/u.test(raw) || isUnc(raw)) return null;
  if (raw.startsWith('/') || raw.startsWith('\\') || /[?#]/u.test(raw)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const parts = folder ? folder.split('/') : [];
  for (const part of decoded.replaceAll('\\', '/').split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.length > 0 ? parts.join('/') : null;
}
