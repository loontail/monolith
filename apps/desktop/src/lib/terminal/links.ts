// Web addresses in terminal text. The terminal never opens a link itself: activating one
// hands it to the link prompt (LinkDialog), which shows the full address and opens it in the
// system browser only after the user confirms (hard constraint 2).

export interface LinkMatch {
  /** 0-based index of the first character in the line text. */
  start: number;
  /** 0-based index one past the last character. */
  end: number;
  url: string;
}

// http(s) only; stops at whitespace, quotes and angle brackets.
const URL_RE = /\bhttps?:\/\/[^\s"'<>`]+/giu;
// Punctuation that usually ends a sentence rather than the address.
const TRAILING = /[.,;:!?]+$/u;

/** The http(s) addresses in one line of terminal text. */
export function findLinks(text: string): LinkMatch[] {
  const out: LinkMatch[] = [];
  for (const match of text.matchAll(URL_RE)) {
    let url = match[0];
    url = url.replace(TRAILING, '');
    url = balanceBrackets(url);
    if (url.length <= 'https://'.length) continue;
    const start = match.index ?? 0;
    out.push({ start, end: start + url.length, url });
  }
  return out;
}

/** Drops a closing bracket that has no opening one inside the address ("(see https://x)"). */
function balanceBrackets(url: string): string {
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  let out = url;
  for (;;) {
    const last = out.at(-1);
    const open = last ? pairs[last] : undefined;
    if (!open) return out;
    const opens = [...out].filter((c) => c === open).length;
    const closes = [...out].filter((c) => c === last).length;
    if (closes <= opens) return out;
    out = out.slice(0, -1);
  }
}
