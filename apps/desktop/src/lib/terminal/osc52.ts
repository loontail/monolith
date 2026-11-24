// OSC 52 (W3-15): a program in a shell may put text on the clipboard (`ESC ] 52 ; c ;
// <base64> ST`), as vim or tmux do on a yank. Monolith only ever writes the clipboard this
// way and never answers a read (`?`): a program cannot read what the user copied.

/** Largest base64 payload taken (about 750 KB of text). */
export const MAX_OSC52_PAYLOAD = 1024 * 1024;

/** The text an OSC 52 payload (`<targets>;<base64>`) sets, or null for a read or junk. */
export function osc52Text(data: string): string | null {
  const split = data.indexOf(';');
  if (split < 0) return null;
  const targets = data.slice(0, split);
  const payload = data.slice(split + 1);
  if (!/^[cpqs0-7]*$/u.test(targets)) return null;
  if (payload === '?' || payload.length > MAX_OSC52_PAYLOAD) return null;
  if (!/^[A-Za-z0-9+/]*={0,2}$/u.test(payload)) return null;
  try {
    const bytes = Uint8Array.from(atob(payload), (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}
