// Find and replace in files (W4-05; ide §4.3): the pure half of the Search view. The core
// searches (`ws_search`, ripgrep's crates, protected files never searched) and replaces
// (`ws_replace`, only over the version the search showed); this module merges the streamed
// results, cuts result lines into highlighted parts, previews a replacement, and plans which
// files a replace may touch.

import type { MatchRange, ReplaceFile, SearchFile_Serialize, SearchOptions } from '$lib/ipc/bindings';

export type SearchFile = SearchFile_Serialize;

/** The comma-separated globs of an include or exclude box. */
export function splitGlobs(text: string): string[] {
  return text
    .split(',')
    .map((g) => g.trim())
    .filter((g) => g !== '');
}

/** Results keep the path order, whatever order the core's threads found them in. */
export function mergeFiles(list: readonly SearchFile[], batch: readonly SearchFile[]): SearchFile[] {
  const out = [...list, ...batch];
  out.sort((a, b) => comparePaths(a.path, b.path));
  return out;
}

/** Folders before the files beside them, then by name, case aside. */
export function comparePaths(a: string, b: string): number {
  const x = a.toLowerCase().split('/');
  const y = b.toLowerCase().split('/');
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const p = x[i] ?? '';
    const q = y[i] ?? '';
    if (p === q) continue;
    const pDir = i < x.length - 1;
    const qDir = i < y.length - 1;
    if (pDir !== qDir) return pDir ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return x.length - y.length;
}

export type PartKind = 'text' | 'match' | 'insert';

export interface Part {
  text: string;
  kind: PartKind;
}

/**
 * A result line's preview as parts: plain text, the matches, and (while a replacement is
 * shown) each match followed by what replaces it. `previewStart` and the match columns are
 * UTF-16 offsets into the line.
 */
export function lineParts(
  preview: string,
  previewStart: number,
  matches: readonly MatchRange[],
  replacement: ((matched: string) => string) | null = null,
): Part[] {
  const parts: Part[] = [];
  const push = (text: string, kind: PartKind) => {
    if (text === '') return;
    const last = parts[parts.length - 1];
    if (last && last.kind === kind) last.text += text;
    else parts.push({ text, kind });
  };
  let at = 0;
  for (const m of matches) {
    const start = Math.max(0, m.start - previewStart);
    const end = Math.min(preview.length, m.end - previewStart);
    if (end <= at || start >= preview.length) continue;
    push(preview.slice(at, Math.max(at, start)), 'text');
    const matched = preview.slice(Math.max(at, start), end);
    push(matched, 'match');
    if (replacement) push(replacement(matched), 'insert');
    at = end;
  }
  push(preview.slice(at), 'text');
  return parts;
}

/**
 * What a match becomes, for the preview only (the core does the real replace): the text
 * itself, or for a regex the replacement with `$1`, `${1}`, `${name}` and `$$` filled in by
 * the browser's regex engine. When that engine reads the pattern differently, the raw text.
 */
export function replacer(options: SearchOptions, replacement: string): (matched: string) => string {
  if (!options.regex) return () => replacement;
  let re: RegExp;
  try {
    re = new RegExp(`^(?:${options.pattern})$`, options.caseSensitive ? 'u' : 'iu');
  } catch {
    return () => replacement;
  }
  const js = replacement.replace(/\$\{(\d+)\}/gu, '$$$1').replace(/\$\{(\w+)\}/gu, '$$<$1>');
  return (matched) => {
    try {
      return re.test(matched) ? matched.replace(re, js) : replacement;
    } catch {
      return replacement;
    }
  };
}

/** A dismissed result: a whole file, or one line of it. */
export const lineKey = (path: string, line: number) => `${path}\n${line}`;

export interface ReplacePlan {
  files: ReplaceFile[];
  matches: number;
  /** Left out: unsaved in an editor, view-only (they change what Claude runs), or lossy. */
  unsaved: number;
  viewOnly: number;
  lossy: number;
}

/**
 * The files and lines a replace may write: every shown line of every shown file, except
 * files with unsaved edits in an editor (the replace would write under them), view-only and
 * lossy files. `only` narrows it to one file, or one line of it.
 */
export function replacePlan(
  files: readonly SearchFile[],
  dismissed: ReadonlySet<string>,
  unsaved: (path: string) => boolean,
  only: { path: string; line?: number } | null = null,
): ReplacePlan {
  const plan: ReplacePlan = { files: [], matches: 0, unsaved: 0, viewOnly: 0, lossy: 0 };
  for (const f of files) {
    if (dismissed.has(f.path)) continue;
    if (only && only.path !== f.path) continue;
    const lines = f.lines.filter(
      (l) => !dismissed.has(lineKey(f.path, l.line)) && (only?.line === undefined || only.line === l.line),
    );
    if (lines.length === 0) continue;
    if (f.viewOnly) plan.viewOnly++;
    else if (f.lossy) plan.lossy++;
    else if (unsaved(f.path)) plan.unsaved++;
    else {
      plan.files.push({ path: f.path, version: f.version, lines: lines.map((l) => l.line) });
      plan.matches += lines.reduce((n, l) => n + l.matches.length, 0);
    }
  }
  return plan;
}
