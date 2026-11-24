// Quick open's query language and display helpers (W4-05; ide §4.3): Ctrl+P lists files of
// the project's folder from the core's index (`ws_quick_open`, ranked by frizbee).
//
//   main.rs        files, fuzzy; several words must all match
//   main.rs:42     … and open it at line 42 (a column after it, `:42:7`, is ignored)
//   :42            go to line 42 of the file on screen
//   @name          go to a definition or heading of the file on screen
//
// Opening is a tab only: nothing is written to a chat (C4).

export type QuickQuery =
  | { kind: 'files'; text: string; line: number | null }
  | { kind: 'line'; line: number | null }
  | { kind: 'symbols'; text: string };

/** Reads what was typed; `rootPath` strips a pasted absolute path down to the root's. */
export function parseQuickQuery(raw: string, rootPath: string | null = null): QuickQuery {
  const s = raw.trim();
  if (s.startsWith(':')) {
    const m = /^:(\d+)(?::\d*)?$/u.exec(s);
    return { kind: 'line', line: m ? Number(m[1]) : null };
  }
  if (s.startsWith('@')) return { kind: 'symbols', text: s.slice(1).trim() };
  const m = /^(.*?)(?::(\d+)(?::\d*)?)?$/u.exec(s);
  let text = (m?.[1] ?? s).replaceAll('\\', '/');
  if (rootPath) {
    const base = `${rootPath.replaceAll('\\', '/').replace(/\/+$/u, '')}/`;
    if (text.toLowerCase().startsWith(base.toLowerCase())) text = text.slice(base.length);
  }
  return {
    kind: 'files',
    text: text.replace(/^\.\//u, ''),
    line: m?.[2] ? Number(m[2]) : null,
  };
}

/** A path as its folder (with a trailing `/`, or '') and its name. */
export function splitPath(path: string): { dir: string; name: string } {
  const at = path.lastIndexOf('/');
  return at < 0 ? { dir: '', name: path } : { dir: path.slice(0, at + 1), name: path.slice(at + 1) };
}

export interface Segment {
  text: string;
  hit: boolean;
}

/**
 * `text` cut into runs that are, or are not, at the highlighted `positions` (UTF-16 offsets
 * into `text` shifted by `offset`).
 */
export function segments(text: string, positions: readonly number[], offset = 0): Segment[] {
  const hits = new Set(positions.map((p) => p - offset));
  const out: Segment[] = [];
  for (let i = 0; i < text.length; i++) {
    const hit = hits.has(i);
    const last = out[out.length - 1];
    if (last && last.hit === hit) last.text += text[i];
    else out.push({ text: text[i] ?? '', hit });
  }
  return out;
}

/** Files picked in quick open, per project, most recent first (a per-window convenience). */
const RECENT_KEY = 'dardanus.quickOpen.recent';
export const RECENT_CAP = 30;

export interface RecentFile {
  /** The root's folder, as the tab target names it. */
  base: string;
  path: string;
}

function loadAll(): Record<string, RecentFile[]> {
  try {
    const raw = globalThis.localStorage?.getItem(RECENT_KEY);
    const value: unknown = raw ? JSON.parse(raw) : {};
    return value && typeof value === 'object' ? (value as Record<string, RecentFile[]>) : {};
  } catch {
    return {};
  }
}

export function recentFiles(projectId: string): RecentFile[] {
  const list = loadAll()[projectId];
  return Array.isArray(list)
    ? list.filter((f) => typeof f?.base === 'string' && typeof f?.path === 'string').slice(0, RECENT_CAP)
    : [];
}

export function rememberFile(projectId: string, file: RecentFile): void {
  try {
    const all = loadAll();
    const same = (f: RecentFile) =>
      f.base.toLowerCase() === file.base.toLowerCase() && f.path.toLowerCase() === file.path.toLowerCase();
    all[projectId] = [file, ...recentFiles(projectId).filter((f) => !same(f))].slice(0, RECENT_CAP);
    globalThis.localStorage?.setItem(RECENT_KEY, JSON.stringify(all));
  } catch {
    // No storage (private window, tests): the list lives for this run only.
  }
}
