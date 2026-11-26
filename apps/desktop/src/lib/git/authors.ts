// Who wrote a commit, in two letters (docs/design/redesign/git.md 2.0): of two words their first letters,
// of one word its first two ("Ki").

import { initials } from '$lib/identity';

export function authorInitials(name: string): string {
  const words = name
    .trim()
    .split(/[\s._-]+/u)
    .filter(Boolean);
  if (words.length !== 1) return initials(name);
  const [first = '', second = ''] = [...(words[0] ?? '')];
  return first.toLocaleUpperCase() + second.toLocaleLowerCase();
}
