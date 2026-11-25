// An account's names (docs/design/redesign/accounts-settings.md 2.10): the label as the user typed it,
// its short name and the letter of its avatar. New labels start with the provider's word ("Claude
// Personal"); the short name leaves that out where what is left names this account alone.

import type { ProfileView } from '$lib/runtime/types';

/** The word a provider's new labels start with. */
const PROVIDER_WORDS: Readonly<Record<string, string>> = { claude: 'Claude' };

type Named = Pick<ProfileView, 'profile'>;

/** The label without its provider's word in front, or null where it has none. */
function withoutWord({ profile }: Named): string | null {
  const word = PROVIDER_WORDS[profile.providerId];
  const label = profile.label.trim();
  if (!word || !label.toLocaleLowerCase().startsWith(`${word.toLocaleLowerCase()} `)) return null;
  const rest = label.slice(word.length).trim();
  return rest === '' ? null : rest;
}

/** "Personal" for "Claude Personal", unless another account goes by that name too; else the label. */
export function shortName(view: Named, all: readonly Named[]): string {
  const rest = withoutWord(view);
  if (rest === null) return view.profile.label.trim();
  const same = (name: string | null) => name?.toLocaleLowerCase() === rest.toLocaleLowerCase();
  const taken = all.some(
    (other) =>
      other.profile.id !== view.profile.id && (same(other.profile.label.trim()) || same(withoutWord(other))),
  );
  return taken ? view.profile.label.trim() : rest;
}

/** The letter of its avatar: the first of its short name. */
export function letter(view: Named, all: readonly Named[]): string {
  const first = [...shortName(view, all)][0];
  return first === undefined ? '?' : first.toLocaleUpperCase();
}
