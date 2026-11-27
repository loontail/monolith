// How the cards of a project's page say why the core refused (docs/design/redesign/git-profiles.md
// 6.19): the words of its code where it has them, else the first line of its own message. One page
// words one failure one way.

import { visibleText } from '$lib/cards/visibleText';
import { refusalText } from '$lib/git-profiles/model';

type Words = Parameters<typeof refusalText>[0];
type Refusal = Parameters<typeof refusalText>[1];

/** Inside a sentence of the page's own: "Not saved: {reason}". */
export function refusal(t: Words, error: Refusal): string {
  return visibleText(refusalText(t, error));
}

/** On a line of its own, as a sentence. */
export function reason(t: Words, error: Refusal): string {
  const text = refusal(t, error);
  return text.charAt(0).toUpperCase() + text.slice(1);
}
