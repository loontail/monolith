// The parser registry of the event contract (W2-00b). Each area file maps the core event
// kinds it reads to a parser; `parserRegistry` joins the areas and refuses a kind that two
// areas claim. A new kind is one entry in its area's parser map (and its variant in that
// area's event union).

import type { SessionEvent } from '$lib/runtime/types';
import type { Obj } from './read';

/** What every chat event carries. */
export interface Base {
  seq: number;
  ts: number;
  itemId: string | null;
}

/** One core event, prepared for a parser. */
export interface ParseContext {
  /** The payload as an object (an empty one when it is not). */
  p: Obj;
  base: Base;
  /** The kind name (`kindName` in read.ts). */
  kind: string;
  event: SessionEvent;
  /** `parentToolUseId` of the payload: the subagent a block belongs to. */
  parent: string | null;
}

/** Reads one kind of core event as a chat event of its area, or null to drop it. */
export type EventParser<E> = (ctx: ParseContext) => (Base & E) | null;

/** An area's parsers by core event kind. */
export type EventParsers<E> = Readonly<Record<string, EventParser<E>>>;

/** Joins the areas' parsers; a kind claimed twice is a programming error. */
export function parserRegistry<E>(
  areas: Readonly<Record<string, EventParsers<E>>>,
): ReadonlyMap<string, EventParser<E>> {
  const out = new Map<string, EventParser<E>>();
  const owner = new Map<string, string>();
  for (const [area, parsers] of Object.entries(areas)) {
    for (const [kind, parse] of Object.entries(parsers)) {
      const first = owner.get(kind);
      if (first) throw new Error(`event kind ${kind} is parsed by both ${first} and ${area}`);
      owner.set(kind, area);
      out.set(kind, parse);
    }
  }
  return out;
}
