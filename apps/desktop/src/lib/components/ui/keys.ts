// The words of a message that names keys ("Saved only with {save}."): its parts, each words or the
// caps of a key's placeholder. Pure; `KeysText` draws them.

import { format, type Params } from '$lib/i18n/index.svelte';

export type KeyPart = { readonly text: string } | { readonly keys: readonly string[] };

const PLACE = /\{(\w+)\}/g;

/**
 * `template` cut at each {name} that `keys` has: there the caps of that name (none for an action
 * without a chord), between them the words with `params` filled in. A value of `params` never
 * becomes caps: the template is cut before it is filled.
 */
export function keyParts(
  template: string,
  keys: Readonly<Record<string, readonly string[]>>,
  params?: Params,
): KeyPart[] {
  const out: KeyPart[] = [];
  const words = (text: string) => {
    if (text !== '') out.push({ text: format(text, params) });
  };
  let at = 0;
  for (const match of template.matchAll(PLACE)) {
    const name = match[1] ?? '';
    if (!Object.hasOwn(keys, name)) continue;
    const caps = keys[name] ?? [];
    words(template.slice(at, match.index));
    if (caps.length > 0) out.push({ keys: caps });
    at = match.index + match[0].length;
  }
  words(template.slice(at));
  return out;
}
