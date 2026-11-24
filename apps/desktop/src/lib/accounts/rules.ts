// Folder rules (profiles.md 3.6, W3-04): "new chats in D:\work\** start with Work". A rule's
// pattern is an absolute folder with two wildcards: `*` stands for any part of one folder
// name and `**` for any number of folders, the folder itself included. Patterns match
// without case against a project's canonical folder; the longest literal pattern wins, and
// a tie goes to the rule listed first. The core checks and normalizes patterns the same
// way before it stores them (apps/desktop/src-tauri/src/accounts.rs, `normalize_pattern`).

import type { FolderRule } from '$lib/runtime/types';

export const MAX_PATTERN_CHARS = 260;

export type PatternProblem =
  'empty' | 'tooLong' | 'notAbsolute' | 'badSegment' | 'badCharacter' | 'badGlobstar' | 'wildcardRoot';

/** The pattern as the core stores it, or why it is refused. */
export function normalizePattern(raw: string): { pattern: string } | { problem: PatternProblem } {
  const text = raw.trim().replaceAll('/', '\\');
  if (text === '') return { problem: 'empty' };
  if ([...text].length > MAX_PATTERN_CHARS) return { problem: 'tooLong' };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f<>"|?]/u.test(text)) return { problem: 'badCharacter' };
  let root: string;
  let rest: string;
  if (text.startsWith('\\\\')) {
    const parts = text.slice(2).split('\\');
    const [server = '', share = ''] = parts;
    if (server === '' || share === '') return { problem: 'notAbsolute' };
    if (/[*:]/u.test(server) || /[*:]/u.test(share)) return { problem: 'wildcardRoot' };
    root = `\\\\${server}\\${share}`;
    rest = parts.slice(2).join('\\');
  } else {
    if (!/^[a-z]:(?:\\|$)/iu.test(text)) return { problem: 'notAbsolute' };
    root = `${text[0]?.toUpperCase()}:`;
    rest = text.slice(3);
  }
  rest = rest.replace(/\\+$/u, '');
  if (rest === '') return { pattern: `${root}\\` };
  const out = [root];
  for (const segment of rest.split('\\')) {
    if (segment === '' || segment === '.' || segment === '..') return { problem: 'badSegment' };
    if (segment.includes(':')) return { problem: 'badCharacter' };
    if (segment.includes('**') && segment !== '**') return { problem: 'badGlobstar' };
    out.push(segment);
  }
  return { pattern: out.join('\\') };
}

/** A folder path as the rules see it: no `\\?\` prefix, backslashes, no trailing `\`. */
export function normalizePath(path: string): string {
  let p = path.trim().replaceAll('/', '\\');
  if (p.startsWith('\\\\?\\UNC\\')) p = `\\\\${p.slice(8)}`;
  else if (p.startsWith('\\\\?\\')) p = p.slice(4);
  if (/^[a-z]:\\?$/iu.test(p)) return `${p.slice(0, 2)}\\`;
  return p.replace(/\\+$/u, '');
}

/** The folder names of a path or pattern; a drive or share root is the first one. */
function segments(path: string): string[] {
  if (path.startsWith('\\\\')) {
    const parts = path.slice(2).split('\\');
    return [`\\\\${parts[0] ?? ''}\\${parts[1] ?? ''}`, ...parts.slice(2)].filter((s) => s !== '');
  }
  return path.split('\\').filter((s) => s !== '');
}

const fold = (s: string) => s.toLocaleLowerCase('en-US');

function segmentMatches(name: string, pattern: string): boolean {
  if (!pattern.includes('*')) return fold(name) === fold(pattern);
  const source = pattern
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
    .join('[^\\\\]*');
  return new RegExp(`^${source}$`, 'iu').test(name);
}

function matchFrom(path: readonly string[], i: number, pattern: readonly string[], j: number): boolean {
  if (j === pattern.length) return i === path.length;
  const head = pattern[j] as string;
  if (head === '**') {
    for (let k = i; k <= path.length; k++) if (matchFrom(path, k, pattern, j + 1)) return true;
    return false;
  }
  if (i === path.length) return false;
  return segmentMatches(path[i] as string, head) && matchFrom(path, i + 1, pattern, j + 1);
}

/** Whether a folder matches a (normalized) pattern. */
export function matchesPattern(folder: string, pattern: string): boolean {
  const normalized = normalizePattern(pattern);
  if (!('pattern' in normalized)) return false;
  return matchFrom(segments(normalizePath(folder)), 0, segments(normalized.pattern), 0);
}

/** How specific a pattern is: its characters other than wildcards. Longer wins. */
export function specificity(pattern: string): number {
  return [...pattern.replaceAll('*', '')].length;
}

/** Each pattern's problem in an editor's list: its own, or a folder another row names too. */
export function ruleProblems(patterns: readonly string[]): (PatternProblem | 'duplicate' | null)[] {
  const normalized = patterns.map(normalizePattern);
  const count = new Map<string, number>();
  for (const n of normalized)
    if ('pattern' in n) count.set(n.pattern.toLowerCase(), (count.get(n.pattern.toLowerCase()) ?? 0) + 1);
  return normalized.map((n) => {
    if ('problem' in n) return n.problem;
    return (count.get(n.pattern.toLowerCase()) ?? 0) > 1 ? 'duplicate' : null;
  });
}

/** The rule for a folder: the longest matching pattern, the first listed on a tie. */
export function matchRule<R extends Pick<FolderRule, 'pattern'>>(
  folder: string,
  rules: readonly R[],
): R | null {
  let best: R | null = null;
  for (const rule of rules)
    if (
      matchesPattern(folder, rule.pattern) &&
      (!best || specificity(rule.pattern) > specificity(best.pattern))
    )
      best = rule;
  return best;
}
