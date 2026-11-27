// DEV ONLY. Find and replace in files over the dev mocks' trees (files-editor.md 2.2, 6.1), as the
// core answers them: a literal or a regular expression (the browser's engine), case and whole word,
// lines around the matches, the unsaved text of editors, `only`, the line cap, the reasons of a bad
// pattern or glob, replace with the case kept and one undo, and the replace of a text.

import type {
  ContextLine,
  ReplaceFile,
  SearchEvent_Serialize,
  SearchFile_Serialize,
  SearchLine,
  SearchOptions,
  SearchOverlay,
} from '$lib/ipc/bindings';
import { preserveCase } from '$lib/workspace/find/preview';

export interface MockFindTree {
  /** The folder's files: relative path to text, or null for a folder. */
  files(): Record<string, string | null>;
  /** The version of a file's text, as reads report it. */
  version(path: string, text: string): { size: number; mtimeMs: number; tag: string; sha256: string };
  /** Writes a file as the core would (version up, the watcher told). */
  write(path: string, text: string): void;
  /** Left out unless asked, as `.gitignore` would. */
  ignored(path: string): boolean;
}

export interface MockFindOptions {
  /** Synthetic results as the core streams them on a large tree: 2,000 files of 10 lines. */
  perf: boolean;
  /** Before the first batch, ms. */
  delay: number;
  /** The search fails at its end (the root went away). */
  fails: boolean;
  /** Files of this size and more are not searched. */
  large: (path: string) => boolean;
}

const PREVIEW_UNITS = 240;
const CONTEXT_MAX = 5;

type Problem = { error: string; reason: string };

/** The core's checks before anything runs. */
function problemOf(o: SearchOptions): Problem | null {
  if (/[\r\n]/u.test(o.pattern)) return { error: 'multiline', reason: 'a line break' };
  if (o.regex) {
    if (/\\n/u.test(o.pattern)) return { error: 'multiline', reason: 'a line break' };
    try {
      new RegExp(o.pattern.replaceAll('(?P<', '(?<'), 'u');
    } catch {
      return { error: 'invalidPattern', reason: 'unclosed group' };
    }
  }
  const bad = (g: string) => {
    try {
      new RegExp(globSource(g), 'u');
      return false;
    } catch {
      return true;
    }
  };
  if (o.include.some(bad)) return { error: 'invalidInclude', reason: 'not a valid pattern' };
  if (o.exclude.some(bad)) return { error: 'invalidExclude', reason: 'not a valid pattern' };
  return null;
}

function matcher(o: SearchOptions): RegExp {
  const source = o.regex
    ? o.pattern.replaceAll('(?P<', '(?<')
    : o.pattern.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&');
  const word = o.wholeWord ? `\\b(?:${source})\\b` : source;
  return new RegExp(word, o.caseSensitive ? 'gu' : 'giu');
}

/** A glob's text as a regular expression: `*` within a part, `**` across parts, `?`, classes, `{a,b}`. */
function globSource(g: string): string {
  let out = '';
  let depth = 0;
  for (let i = 0; i < g.length; i++) {
    const c = g[i] ?? '';
    if (c === '*' && g[i + 1] === '*') {
      out += '.*';
      i++;
    } else if (c === '*') out += '[^/]*';
    else if (c === '?') out += '[^/]';
    else if (c === '[') {
      // A `]` first in the class is one of its characters.
      let j = i + 1;
      const negated = g[j] === '!';
      if (negated) j++;
      let body = '';
      if (g[j] === ']') {
        body += '\\]';
        j++;
      }
      for (; j < g.length && g[j] !== ']'; j++) body += (g[j] ?? '').replace(/[\\^\]]/u, '\\$&');
      if (j >= g.length) throw new SyntaxError('an unclosed class');
      out += `[${negated ? '^' : ''}${body}]`;
      i = j;
    } else if (c === '{') {
      out += '(?:';
      depth++;
    } else if (c === '}') {
      out += ')';
      depth--;
    } else if (c === ',' && depth > 0) out += '|';
    else out += c.replace(/[.+^$()|\\]/u, '\\$&');
  }
  return out;
}

/** A glob as the core reads it, for the mocks. */
function globMatches(glob: string, path: string): boolean {
  const g = glob
    .trim()
    .replaceAll('\\', '/')
    .replace(/^\.?\//u, '')
    .replace(/\/$/u, '');
  if (!g) return false;
  const re = globSource(g);
  const anchored = g.includes('/') || g.startsWith('**') ? `^${re}(?:/.*)?$` : `(?:^|/)${re}(?:/.*)?$`;
  return new RegExp(anchored, 'iu').test(path);
}

function previewOf(
  line: string,
  first: number,
): { preview: string; previewStart: number; cutBefore: boolean } {
  const blanks = line.length - line.trimStart().length;
  const start = Math.max(first >= blanks ? blanks : 0, first - 26);
  return {
    preview: line.slice(start, start + PREVIEW_UNITS),
    previewStart: start,
    cutBefore: line.slice(0, start).trim() !== '',
  };
}

/** A file's results, or null without a match. */
function searchText(path: string, text: string, o: SearchOptions, budget: { left: number }) {
  const re = matcher(o);
  const all = text.split(/\r\n|\n/u);
  const found: SearchLine[] = [];
  for (let i = 0; i < all.length && budget.left > 0; i++) {
    const line = all[i] ?? '';
    const hits = [...line.matchAll(re)]
      .filter((m) => m[0] !== '')
      .map((m) => ({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length }));
    if (hits.length === 0) continue;
    budget.left--;
    found.push({ line: i + 1, ...previewOf(line, hits[0]?.start ?? 0), matches: hits });
  }
  if (found.length === 0) return null;
  const reach = Math.min(CONTEXT_MAX, o.context ?? 0);
  const numbers = new Set(found.map((l) => l.line));
  const context: ContextLine[] = [];
  if (reach > 0)
    all.forEach((line, i) => {
      const n = i + 1;
      if (numbers.has(n)) return;
      if (found.some((l) => Math.abs(l.line - n) <= reach))
        context.push({ line: n, text: line.trimStart().slice(0, PREVIEW_UNITS) });
    });
  return { lines: found, context };
}

export function mockFind(tree: MockFindTree, opts: () => MockFindOptions) {
  // Undo entries: the texts before a replace, by id.
  const undos = new Map<number, { path: string; text: string; left: string }[]>();
  let nextUndo = 1;
  let nextSearch = 1;

  function search(o: SearchOptions, overlays: SearchOverlay[]) {
    const max = Math.min(Math.max(1, o.maxLines ?? 20_000), 100_000);
    const budget = { left: max };
    const over = new Map(overlays.map((v) => [v.path.toLowerCase(), v.text]));
    const all = tree.files();
    const names = o.only ?? Object.keys(all);
    let skippedLarge = 0;
    const files: SearchFile_Serialize[] = [];
    for (const path of names) {
      const disk = all[path];
      if (typeof disk !== 'string') continue;
      if (!o.includeIgnored && tree.ignored(path)) continue;
      if (o.include.length > 0 && !o.include.some((g) => globMatches(g, path))) continue;
      if (o.exclude.some((g) => globMatches(g, path))) continue;
      const overlay = over.get(path.toLowerCase());
      if (overlay === undefined && opts().large(path)) {
        skippedLarge++;
        continue;
      }
      const found = searchText(path, overlay ?? disk, o, budget);
      if (!found) continue;
      files.push({
        path,
        version: overlay === undefined ? tree.version(path, disk) : null,
        ...found,
        overlay: overlay !== undefined,
        guarded: path.endsWith('.mcp.json') || path.endsWith('managed-settings.json'),
        lossy: false,
      });
    }
    return { files, skippedLarge, limitHit: budget.left === 0 };
  }

  function replaceLine(
    o: SearchOptions,
    line: string,
    replacement: string,
    preserve: boolean,
  ): { text: string; n: number } {
    let n = 0;
    const text = line.replace(matcher(o), (...args: unknown[]) => {
      const matched = String(args[0]);
      if (matched === '') return matched;
      n++;
      const groups = args.slice(1, -2) as (string | undefined)[];
      const named = (args.at(-1) ?? {}) as Record<string, string | undefined>;
      const out = o.regex
        ? replacement.replace(/\$(\$|\d+|\{(\w+)\})/gu, (_, what: string, name?: string) =>
            what === '$'
              ? '$'
              : name !== undefined
                ? (named[name] ?? groups[Number(name) - 1] ?? '')
                : (groups[Number(what) - 1] ?? ''),
          )
        : replacement;
      return preserve ? preserveCase(matched, out) : out;
    });
    return { text, n };
  }

  function replaceText(
    o: SearchOptions,
    text: string,
    lines: readonly number[],
    replacement: string,
    preserve: boolean,
  ) {
    const all = text.split('\n');
    let replaced = 0;
    for (const l of lines) {
      const line = all[l - 1];
      if (line === undefined) return null;
      const body = line.endsWith('\r') ? line.slice(0, -1) : line;
      const r = replaceLine(o, body, replacement, preserve);
      if (r.n === 0) return null;
      replaced += r.n;
      all[l - 1] = r.text + (line.endsWith('\r') ? '\r' : '');
    }
    return { text: all.join('\n'), replaced };
  }

  /** 2,000 files of 10 matching lines, a batch every 16 ms as the core sends them. */
  function stream(o: SearchOptions, on: (event: SearchEvent_Serialize) => void): void {
    const at = (d: number, f: number) =>
      `pkg${String(d % 50).padStart(2, '0')}/mod${String(d).padStart(4, '0')}/item_${f}.rs`;
    const file = (d: number): SearchFile_Serialize => {
      const lines = Array.from({ length: 10 }, (_, i) => {
        const text = `    let ${o.pattern} = handle(${d}, ${i}); // keeps the ${o.pattern} of module ${d}`;
        const start = text.indexOf(o.pattern);
        return {
          line: i * 7 + 3,
          preview: text.trimStart(),
          previewStart: 4,
          cutBefore: false,
          matches: [{ start, end: start + o.pattern.length }],
        };
      });
      return {
        path: at(d, 7),
        version: tree.version(at(d, 7), ''),
        lines,
        context: [],
        overlay: false,
        guarded: false,
        lossy: false,
      };
    };
    let d = 0;
    const tick = () => {
      const batch: SearchFile_Serialize[] = [];
      for (let i = 0; i < 100 && d < 2000; i++, d++) batch.push(file(d));
      on({ kind: 'files', files: batch });
      if (d < 2000) setTimeout(tick, 16);
      else
        on({
          kind: 'done',
          summary: {
            files: 2000,
            lines: 20_000,
            matches: 20_000,
            searched: 200_000,
            skippedLarge: 0,
            skippedRemote: 0,
            limitHit: false,
            cancelled: false,
            elapsedMs: 320,
            firstMs: 12,
            error: null,
          },
        });
    };
    setTimeout(tick, 12);
  }

  const ok = <T>(data: T) => ({ status: 'ok' as const, data });
  const fail = (code: string, message = code) => ({
    status: 'error' as const,
    error: { kind: 'invalidValue', code, message },
  });

  return {
    searchRoot: async (
      _root: string,
      o: SearchOptions,
      overlays: SearchOverlay[],
      on: (event: SearchEvent_Serialize) => void,
    ): Promise<{ id: number } | { error: string; reason: string }> => {
      const problem = problemOf(o);
      if (problem) return problem;
      const id = nextSearch++;
      if (opts().perf && !o.only) {
        stream(o, on);
        return { id };
      }
      const { files, skippedLarge, limitHit } = search(o, overlays);
      const { delay, fails } = opts();
      setTimeout(() => {
        // In batches, as the core sends them.
        for (let i = 0; i < files.length; i += 50) on({ kind: 'files', files: files.slice(i, i + 50) });
        on({
          kind: 'done',
          summary: {
            files: files.length,
            lines: files.reduce((n, f) => n + f.lines.length, 0),
            matches: files.reduce((n, f) => n + f.lines.reduce((m, l) => m + l.matches.length, 0), 0),
            searched: Object.keys(tree.files()).length,
            skippedLarge,
            skippedRemote: 0,
            limitHit,
            cancelled: false,
            elapsedMs: delay,
            firstMs: delay,
            error: fails ? 'unavailable' : null,
          },
        });
      }, delay);
      return { id };
    },
    wsReplace: async (
      _root: string,
      o: SearchOptions,
      replacement: string,
      preserve: boolean,
      files: ReplaceFile[],
    ) => {
      const kept: { path: string; text: string; left: string }[] = [];
      const outcomes = files.map((f) => {
        const text = tree.files()[f.path];
        if (typeof text !== 'string' || tree.version(f.path, text).tag !== f.version.tag)
          return { path: f.path, replaced: 0, error: 'conflict' as const, version: null };
        if (f.path.endsWith('.mcp.json'))
          return { path: f.path, replaced: 0, error: 'denied' as const, version: null };
        const r = replaceText(o, text, f.lines, replacement, preserve);
        if (!r) return { path: f.path, replaced: 0, error: 'conflict' as const, version: null };
        tree.write(f.path, r.text);
        kept.push({ path: f.path, text, left: r.text });
        return { path: f.path, replaced: r.replaced, error: null, version: tree.version(f.path, r.text) };
      });
      let undo: number | null = null;
      if (kept.length > 0) {
        undo = nextUndo++;
        undos.set(undo, kept);
      }
      return ok({ outcomes, undo }) as never;
    },
    wsReplaceUndo: async (undo: number) => {
      const entry = undos.get(undo);
      undos.delete(undo);
      if (!entry) return fail('notFound') as never;
      return ok(
        entry.map((f) => {
          const now = tree.files()[f.path];
          if (now !== f.left) return { path: f.path, replaced: 0, error: 'conflict', version: null };
          tree.write(f.path, f.text);
          return { path: f.path, replaced: 0, error: null, version: tree.version(f.path, f.text) };
        }),
      ) as never;
    },
    wsReplaceText: async (
      o: SearchOptions,
      replacement: string,
      preserve: boolean,
      text: string,
      lines: number[],
    ) => {
      const problem = problemOf(o);
      if (problem) return fail(problem.error, problem.reason) as never;
      const r = replaceText(o, text, lines, replacement, preserve);
      return (r ? ok(r) : fail('conflict')) as never;
    },
  };
}
