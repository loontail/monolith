// One area of the English dictionary (W2-00b): its strings and the key prefixes it owns. A
// key belongs to the area that declares its longest matching prefix (`chat.state.` beats
// `chat.`), so a new string goes to the file that owns its prefix, and a new area claims a
// new prefix (checked by areas.test.ts).

export interface EnArea<S extends Readonly<Record<string, string>>> {
  /** Key prefixes, each ending in a dot. */
  readonly prefixes: readonly string[];
  readonly strings: S;
}

export function area<const S extends Readonly<Record<string, string>>>(
  prefixes: readonly string[],
  strings: S,
): EnArea<S> {
  return { prefixes, strings };
}

/** The area owning a key: the one with the longest matching prefix, or null. */
export function ownerOf(
  key: string,
  areas: Readonly<Record<string, { readonly prefixes: readonly string[] }>>,
): string | null {
  let best: { area: string; prefix: string } | null = null;
  for (const [name, a] of Object.entries(areas))
    for (const prefix of a.prefixes)
      if (key.startsWith(prefix) && (!best || prefix.length > best.prefix.length))
        best = { area: name, prefix };
  return best?.area ?? null;
}
