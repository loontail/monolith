// What a result line shows (files-editor.md 2.2): its parts (text, matches and, with Replace on, what
// replaces each match), the replacement a match gets, and the case it keeps. The core does the real
// replace (`ws_replace`, `ws_replace_text`); this module only previews it, with the same reading of
// `$1` and `${name}` and the same table of cases (search.rs `PRESERVE_CASES`). The browser's regex
// engine finds the groups: where it reads a pattern otherwise than the core, the preview shows the
// replacement as typed, and the replace dialog asks the core for the line.

import type { MatchRange, SearchOptions } from '$lib/ipc/bindings';

// ---- The case of what is replaced ----

const SPLIT = /[-_]/u;

function one(match: string, text: string): string {
  const upper = match.toUpperCase();
  const lower = match.toLowerCase();
  // Letters without a case say nothing.
  if (upper === lower) return text;
  if (match === upper) return text.toUpperCase();
  if (match === lower) return text.toLowerCase();
  const [first = ''] = match;
  const [to = ''] = text;
  if (first === first.toUpperCase() && first !== first.toLowerCase())
    return to.toUpperCase() + text.slice(to.length);
  return to.toLowerCase() + text.slice(to.length);
}

/**
 * `text` in the case of `match`: an all-upper match gives an all-upper replacement, all-lower
 * all-lower, a capitalised one a capitalised one; parts split at `-` or `_` follow the same rule when
 * both sides have the same number of them.
 */
export function preserveCase(match: string, text: string): string {
  const from = match.split(SPLIT);
  const to = text.split(SPLIT);
  if (from.length < 2 || from.length !== to.length) return one(match, text);
  const marks = [...text].filter((c) => SPLIT.test(c));
  return to.map((part, i) => one(from[i] ?? '', part) + (marks[i] ?? '')).join('');
}

// ---- Parts of a line ----

export type PartKind = 'text' | 'match' | 'insert';

export interface Part {
  text: string;
  kind: PartKind;
}

/**
 * A result line's preview as parts: plain text, the matches, and (while a replacement is shown) each
 * match followed by what replaces it. `previewStart` and the match columns are UTF-16 offsets into
 * the line.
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
    if (last && last.kind === kind && kind === 'text') last.text += text;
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

// ---- What a match becomes ----

/** A regex replacement's piece: text, or a group by its number or name. */
type Piece = { text: string } | { group: number } | { name: string };

/**
 * Reads a regex replacement as the core does (`pieces` in search.rs): `$$` is a dollar, `$N` and
 * `${N}` a group by number, `${name}` one by name; anything else is text as typed.
 */
function replacementPieces(replacement: string, groups: number, names: readonly string[]): Piece[] {
  const out: Piece[] = [];
  let rest = replacement;
  for (let at = rest.indexOf('$'); at >= 0; at = rest.indexOf('$')) {
    out.push({ text: rest.slice(0, at) });
    const after = rest.slice(at + 1);
    const digits = /^\d+/u.exec(after)?.[0] ?? '';
    let taken = digits.length;
    // The longest number that is a group: `$10` is group 1 and a `0` without a group 10.
    while (taken > 0 && Number(digits.slice(0, taken)) > groups) taken--;
    const name = /^\{([^}]*)\}/u.exec(after)?.[1];
    if (after.startsWith('$')) {
      out.push({ text: '$' });
      rest = after.slice(1);
    } else if (taken > 0) {
      out.push({ group: Number(digits.slice(0, taken)) });
      rest = after.slice(taken);
    } else if (name !== undefined && /^\d+$/u.test(name) && Number(name) <= groups) {
      out.push({ group: Number(name) });
      rest = after.slice(name.length + 2);
    } else if (name !== undefined && names.includes(name)) {
      out.push({ name });
      rest = after.slice(name.length + 2);
    } else {
      out.push({ text: '$' });
      rest = after;
    }
  }
  out.push({ text: rest });
  return out;
}

/**
 * What a match becomes, for the preview only: the text itself, or for a regex the replacement with
 * its groups, in the match's case with `preserve`. The browser's engine finds the groups; when it
 * cannot read the pattern, or does not match what the core matched, the replacement shows as typed.
 */
export function replacer(
  options: Pick<SearchOptions, 'pattern' | 'regex' | 'caseSensitive'>,
  replacement: string,
  preserve = false,
): (matched: string) => string {
  const cased = (matched: string, out: string) => (preserve ? preserveCase(matched, out) : out);
  if (!options.regex) return (matched) => cased(matched, replacement);
  let re: RegExp;
  let pieces: Piece[];
  try {
    // Rust also writes a named group `(?P<name>`.
    const pattern = options.pattern.replaceAll('(?P<', '(?<');
    re = new RegExp(`^(?:${pattern})$`, options.caseSensitive ? 'u' : 'iu');
    const probe = new RegExp(`(?:${pattern})|`, 'u').exec('');
    pieces = replacementPieces(replacement, (probe?.length ?? 1) - 1, Object.keys(probe?.groups ?? {}));
  } catch {
    return (matched) => cased(matched, replacement);
  }
  return (matched) => {
    const m = re.exec(matched);
    if (!m) return cased(matched, replacement);
    const out = pieces
      .map((p) => ('text' in p ? p.text : (('group' in p ? m[p.group] : m.groups?.[p.name]) ?? '')))
      .join('');
    return cased(matched, out);
  };
}

/** The text a regex search finds the typed text as (the editor's selection with Regex on). */
export function escapeRegex(text: string): string {
  return text.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&');
}
