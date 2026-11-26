// Replacing with the case of what was there (files-editor.md 2.2): an all-upper match gives an
// all-upper replacement, all-lower all-lower, a capitalised one a capitalised one; parts split at `-`
// or `_` follow the same rule when both sides have the same number of them.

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

export function preserveCase(match: string, text: string): string {
  const from = match.split(SPLIT);
  const to = text.split(SPLIT);
  if (from.length < 2 || from.length !== to.length) return one(match, text);
  const marks = [...text].filter((c) => SPLIT.test(c));
  return to.map((part, i) => one(from[i] ?? '', part) + (marks[i] ?? '')).join('');
}
