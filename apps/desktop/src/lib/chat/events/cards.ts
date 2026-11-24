// Interaction cards (chat-structured.md 3): a request opens, is answered or closes; an
// MCP server confirms a URL-mode elicitation (W3-07).
// Nothing in these events answers anything (constraint 11).

import type { Value } from '$lib/ipc/client';
import type { InteractionRequest } from '$lib/runtime/types';
import { obj, str } from './read';
import type { EventParsers } from './registry';

export type CardEvent =
  | { type: 'cardOpened'; request: InteractionRequest }
  | { type: 'cardAnswered'; requestId: string; optionId: string | null }
  | { type: 'cardClosed'; requestId: string; reason: string | null }
  /** An MCP server confirmed a URL-mode elicitation (`system/elicitation_complete`, W3-07). */
  | { type: 'elicitationCompleted'; server: string | null; elicitationId: string };

function isRequest(v: Value | undefined): boolean {
  const r = obj(v);
  return !!r && typeof r.id === 'string' && typeof r.sessionId === 'string' && Array.isArray(r.options);
}

export const cardParsers: EventParsers<CardEvent> = {
  interactionOpened: ({ p, base }) =>
    isRequest(p.request)
      ? { ...base, type: 'cardOpened', request: p.request as unknown as InteractionRequest }
      : null,
  interactionAnswered: ({ p, base }) => {
    const requestId = str(p.requestId);
    return requestId ? { ...base, type: 'cardAnswered', requestId, optionId: str(p.optionId) } : null;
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
