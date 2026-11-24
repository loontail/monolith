// Stored images and structured tool results (W2-09; chat-structured.md 2.1): the
// references `userPrompt.attachments[]` and `toolCallFinished.result.attachments[]` carry
// (never the data), and the version-tagged `toolCallFinished.structured` projection.

import type { Value } from '$lib/ipc/client';
import { list, num, obj, str, type Obj } from './read';

/** An image a chat stored, by its SHA-256; its thumbnail comes from `attachment_thumbnail`. */
export interface ImageRef {
  /** The chat that stored it (the event's session). */
  sessionId: string;
  /** 64 lowercase hex digits. */
  hash: string;
  mediaType: string;
  width: number | null;
  height: number | null;
}

/** The projection schema this UI reads (`structured.v`). */
export const STRUCTURED_VERSION = 1;

/** `toolCallFinished.structured`: `{ v, kind, tool, ... }` (adapter `stream/results.rs`). */
export type StructuredResult = Obj & { v: number; kind: string; tool: string };

const HASH = /^[0-9a-f]{64}$/;

/**
 * One reference as an image to show, or null: not an image, not stored (`stored: false`),
 * or a hash that is not 64 lowercase hex digits.
 */
export function imageRef(v: Value | undefined, sessionId: string): ImageRef | null {
  const r = obj(v);
  const hash = str(r?.hash);
  if (!r || !hash || !HASH.test(hash) || r.stored === false || r.kind === 'file') return null;
  return {
    sessionId,
    hash,
    mediaType: str(r.mediaType) ?? '',
    width: num(r.width),
    height: num(r.height),
  };
}

export function imageRefs(v: Value | undefined, sessionId: string): ImageRef[] {
  const out: ImageRef[] = [];
  for (const raw of list(v)) {
    const ref = imageRef(raw, sessionId);
    if (ref && !out.some((r) => r.hash === ref.hash)) out.push(ref);
  }
  return out;
}

/** The projection when this UI knows its version, else null (a newer one is ignored). */
export function structuredOf(v: Value | undefined): StructuredResult | null {
  const s = obj(v);
  if (!s || s.v !== STRUCTURED_VERSION || typeof s.kind !== 'string' || typeof s.tool !== 'string')
    return null;
  return s as StructuredResult;
}
