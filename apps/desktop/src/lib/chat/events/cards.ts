// Interaction cards (chat-structured.md 3): a request opens, is answered or closes; an
// MCP server confirms a URL-mode elicitation (W3-07).
// Nothing in these events answers anything (constraint 11).

import type { Value } from '$lib/ipc/client';
import type { InteractionRequest } from '$lib/runtime/types';
import { list, obj, str } from './read';
import type { EventParsers } from './registry';

/** What the user answered (docs/design/redesign/chat.md 6.1): form values are never in it. */
export type AnswerRecord =
  | {
      kind: 'permission';
      outcome: 'allowOnce' | 'allowSession' | 'allowAlways' | 'deny';
      /** The rules or folders an "always" answer saved. */
      rule: string | null;
      /** The permission mode it switched to instead (`acceptEdits`). */
      mode: string | null;
      scope: string | null;
      note: string | null;
    }
  | {
      kind: 'question';
      answers: { question: string; chosen: { text: string; own: boolean }[] }[];
      skipped: boolean;
      note: string | null;
    }
  | { kind: 'plan'; approved: boolean; mode: string | null; note: string | null }
  | { kind: 'elicitation'; outcome: 'accepted' | 'opened' | 'declined' | 'cancelled'; server: string };

export type CardEvent =
  | { type: 'cardOpened'; request: InteractionRequest }
  | { type: 'cardAnswered'; requestId: string; optionId: string | null; record: AnswerRecord | null }
  | { type: 'cardClosed'; requestId: string; reason: string | null }
  /** An MCP server confirmed a URL-mode elicitation (`system/elicitation_complete`, W3-07). */
  | { type: 'elicitationCompleted'; server: string | null; elicitationId: string };

function isRequest(v: Value | undefined): boolean {
  const r = obj(v);
  return !!r && typeof r.id === 'string' && typeof r.sessionId === 'string' && Array.isArray(r.options);
}

const oneOf = <V extends string>(v: string | null, all: readonly V[]): V | null =>
  all.find((x) => x === v) ?? null;

function recordOf(v: Value | undefined): AnswerRecord | null {
  const r = obj(v);
  const note = str(r?.note);
  switch (str(r?.kind)) {
    case 'permission': {
      const outcome = oneOf(str(r?.outcome), ['allowOnce', 'allowSession', 'allowAlways', 'deny'] as const);
      return (
        outcome && {
          kind: 'permission',
          outcome,
          rule: str(r?.rule),
          mode: str(r?.mode),
          scope: str(r?.scope),
          note,
        }
      );
    }
    case 'question':
      return {
        kind: 'question',
        answers: list(r?.answers).flatMap((raw) => {
          const a = obj(raw);
          const question = str(a?.question);
          if (!a || question === null) return [];
          const chosen = list(a.chosen).flatMap((c) => {
            const text = str(obj(c)?.text);
            return text === null ? [] : [{ text, own: obj(c)?.own === true }];
          });
          return [{ question, chosen }];
        }),
        skipped: r?.skipped === true,
        note,
      };
    case 'plan':
      return { kind: 'plan', approved: r?.approved === true, mode: str(r?.mode), note };
    case 'elicitation': {
      const outcome = oneOf(str(r?.outcome), ['accepted', 'opened', 'declined', 'cancelled'] as const);
      return outcome && { kind: 'elicitation', outcome, server: str(r?.server) ?? '' };
    }
    default:
      return null;
  }
}

export const cardParsers: EventParsers<CardEvent> = {
  interactionOpened: ({ p, base }) =>
    isRequest(p.request)
      ? { ...base, type: 'cardOpened', request: p.request as unknown as InteractionRequest }
      : null,
  interactionAnswered: ({ p, base }) => {
    const requestId = str(p.requestId);
    return requestId
      ? { ...base, type: 'cardAnswered', requestId, optionId: str(p.optionId), record: recordOf(p.record) }
      : null;
  },
  interactionClosed: ({ p, base }) => {
    const requestId = str(p.requestId);
    return requestId ? { ...base, type: 'cardClosed', requestId, reason: str(p.reason) } : null;
  },
  elicitationCompleted: ({ p, base }) => {
    const elicitationId = str(p.elicitationId);
    return elicitationId
      ? { ...base, type: 'elicitationCompleted', server: str(p.mcpServerName), elicitationId }
      : null;
  },
};
