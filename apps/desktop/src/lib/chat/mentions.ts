// `@` mentions in the composer (W3-06b; cli-features D3): `@path` asks Claude Code to read
// that file or folder with the message. Dardanus only writes the text into the draft (C4):
// what the box shows is what is sent. The picker's query is the word after an `@` at the
// caret; picking replaces that word with the mention and a space.

/** The query of an `@` mention the caret is in (`@src/ma|`), or null. */
export function atQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const m = /(^|[\s(])@("?[^\s"@]*)$/u.exec(before);
  if (!m) return null;
  const start = before.length - (m[2]?.length ?? 0) - 1;
  const query = (m[2] ?? '').replace(/^"/u, '');
  if (query.length > 200) return null;
  return { start, query };
}

/** A path as a mention: `@src/main.rs`, quoted when it holds a space. */
export function mention(path: string): string {
  return /\s/u.test(path) ? `@"${path}"` : `@${path}`;
}

/**
 * The path a mention should carry: relative to the chat's folder with `/` when inside it,
 * else the absolute Windows path.
 */
export function mentionPath(absolute: string, cwd: string | null): string {
  if (cwd) {
    const base = cwd.replace(/[\\/]+$/u, '');
    if (absolute.toLowerCase().startsWith(`${base.toLowerCase()}\\`))
      return absolute.slice(base.length + 1).replaceAll('\\', '/');
    if (absolute.toLowerCase() === base.toLowerCase()) return '.';
  }
  return absolute;
}

/** Replaces the query at `start` (its `@` included) with `@path ` and puts the caret after it. */
export function pickMention(
  text: string,
  caret: number,
  start: number,
  path: string,
): { text: string; caret: number } {
  const inserted = `${mention(path)} `;
  const after = text.slice(caret).replace(/^\S*/u, '');
  const next = `${text.slice(0, start)}${inserted}${after.replace(/^ /u, '')}`;
  return { text: next, caret: start + inserted.length };
}

/** Appends a mention to a draft ("Attach as context"), on a line of its own when needed. */
export function appendMention(draft: string, path: string): string {
  const m = mention(path);
  if (!draft.trim()) return `${m} `;
  return /\s$/u.test(draft) ? `${draft}${m} ` : `${draft} ${m} `;
}
