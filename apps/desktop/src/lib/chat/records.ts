// What was asked and how it was answered, as the conversation keeps it (docs/design/redesign/chat.md
// 2.19): a question with its answers, a plan that was approved or not, a server's form, and what
// lapsed. A permission's answer stands in the step of its call. An open card is the dock's.

import { cardHeadline, cardKind, elicitationPayload } from '$lib/cards/model';
import type { CardEntry } from '$lib/stores/cards.svelte';

export type CardRecord =
  /** The questions with their answers; null for one that was skipped. */
  | { kind: 'question'; rows: readonly { question: string; answer: string | null }[] }
  | { kind: 'plan'; approved: boolean; note: string | null }
  /** `waiting`: its page was opened and the server has not confirmed yet, while the chat runs. */
  | { kind: 'elicitation'; outcome: 'answered' | 'declined' | 'confirmed' | 'waiting'; server: string }
  | { kind: 'lapsed'; how: 'expired' | 'withdrawn'; title: string }
  /** It was answered, and nothing says how. */
  | { kind: 'answered'; title: string };

/**
 * The record of a card that is no longer open; null for an open one and for a permission. `running`:
 * the chat's process runs (an opened page may still be confirmed).
 */
export function recordOf(entry: CardEntry, confirmed = false, running = false): CardRecord | null {
  const kind = cardKind(entry.request.kind);
  if (entry.status === 'open' || entry.status === 'sending' || kind === 'permission') return null;
  const title = cardHeadline(entry.request);
  const server = kind === 'elicitation' ? elicitationPayload(entry.request).server : '';
  if (entry.status !== 'answered') {
    // A page the server waited for was confirmed: that closed its card.
    if (kind === 'elicitation' && (confirmed || entry.status === 'completed'))
      return { kind: 'elicitation', outcome: 'confirmed', server };
    return { kind: 'lapsed', how: entry.status === 'expired' ? 'expired' : 'withdrawn', title };
  }
  // The runtime's record comes with its `interactionAnswered`; until then (the click's own answer
  // came back first) the option the user picked says what it was.
  const record = entry.record ?? null;
  const declined = entry.request.options.find((o) => o.id === entry.answeredWith)?.kind === 'deny';
  switch (kind) {
    case 'question':
      if (record?.kind === 'question')
        return {
          kind: 'question',
          rows: record.answers.map((a) => ({
            question: a.question,
            answer: record.skipped || a.chosen.length === 0 ? null : a.chosen.map((c) => c.text).join(', '),
          })),
        };
      return declined
        ? { kind: 'question', rows: [{ question: title, answer: null }] }
        : { kind: 'answered', title };
    case 'plan':
      return record?.kind === 'plan'
        ? { kind: 'plan', approved: record.approved, note: record.note }
        : { kind: 'plan', approved: !declined, note: null };
    case 'elicitation': {
      if (confirmed) return { kind: 'elicitation', outcome: 'confirmed', server };
      const opened =
        record?.kind === 'elicitation' ? record.outcome === 'opened' : entry.answeredWith === 'open-url';
      if (opened && running) return { kind: 'elicitation', outcome: 'waiting', server };
      const no =
        record?.kind === 'elicitation'
          ? record.outcome === 'declined' || record.outcome === 'cancelled'
          : declined;
      return { kind: 'elicitation', outcome: no ? 'declined' : 'answered', server };
    }
    default:
      return { kind: 'answered', title };
  }
}
