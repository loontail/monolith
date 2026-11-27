// External links (hard constraint 2): the UI checks a link, shows its full address and
// site, and only after the user confirms asks the core to open it in the system
// browser. The core repeats the same checks (src-tauri/src/links.rs).

export const MAX_URL_LEN = 8 * 1024;

export type LinkRefusal = 'tooLong' | 'badCharacters' | 'malformed' | 'scheme' | 'noHost' | 'credentials';

export type LinkCheck =
  { ok: true; url: string; host: string; secure: boolean } | { ok: false; reason: LinkRefusal };

// Controls, whitespace, soft hyphen, zero-width and bidi characters: they make the address
// shown in the dialog differ from the one that opens.
const CONTROL_OR_SPACE = /[\p{Cc}\s]/u;
/** Code point ranges (inclusive) of soft hyphen, zero-width and bidi control characters. */
const INVISIBLE: readonly (readonly [number, number])[] = [
  [0xad, 0xad],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x2064],
  [0x2066, 0x2069],
  [0xfeff, 0xfeff],
];

function hasBadCharacters(raw: string): boolean {
  if (CONTROL_OR_SPACE.test(raw)) return true;
  for (const ch of raw) {
    const cp = ch.codePointAt(0) ?? 0;
    if (INVISIBLE.some(([lo, hi]) => cp >= lo && cp <= hi)) return true;
  }
  return false;
}

/** Checks a raw link and returns the normalized address that is shown and opened. */
export function checkExternalUrl(raw: string): LinkCheck {
  if (raw.length > MAX_URL_LEN) return { ok: false, reason: 'tooLong' };
  if (hasBadCharacters(raw)) return { ok: false, reason: 'badCharacters' };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, reason: 'scheme' };
  if (url.hostname === '') return { ok: false, reason: 'noHost' };
  if (url.username !== '' || url.password !== '') return { ok: false, reason: 'credentials' };
  // `href` is normalized: internationalized host names appear in punycode, which is
  // what the dialog shows to defeat look-alike characters.
  return { ok: true, url: url.href, host: url.hostname, secure: url.protocol === 'https:' };
}
