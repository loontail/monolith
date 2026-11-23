// Tolerant readers for event payloads (brief 12.3): a missing or mistyped field gets a
// neutral value; nothing here throws.

import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';

export type Obj = Record<string, Value>;

export const obj = (v: Value | undefined): Obj | null =>
  v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v) ? v : null;
export const str = (v: Value | undefined): string | null => (typeof v === 'string' ? v : null);
export const text = (v: Value | undefined): string => (typeof v === 'string' ? v : '');
export const num = (v: Value | undefined): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;
export const list = (v: Value | undefined): Value[] => (Array.isArray(v) ? v : []);
export const strings = (v: Value | undefined): string[] =>
  list(v).flatMap((x) => {
    if (typeof x === 'string') return [x];
    const name = str(obj(x)?.name);
    return name ? [name] : [];
  });

/** The kind name of a core event: a variant, or the name inside `other`. */
export function kindName(event: Pick<SessionEvent, 'kind'>): string {
  return event.kind.type === 'other' ? event.kind.value : event.kind.type;
}
