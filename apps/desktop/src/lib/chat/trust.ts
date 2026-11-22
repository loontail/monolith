// What the trust dialog lists (docs/design/chat-structured.md 1): the folder's items by
// kind, in the order a reader should weigh them (what runs on its own first).

import type { TrustItem, TrustItemKind } from '$lib/runtime/types';

export const TRUST_ORDER: readonly TrustItemKind[] = [
  'helper',
  'hook',
  'mcpServer',
  'mcpSetting',
  'plugin',
  'env',
  'skill',
  'agent',
  'command',
  'instructions',
  'unreadable',
  'other',
];

export interface TrustGroup {
  kind: TrustItemKind;
  items: TrustItem[];
}

export function trustGroups(items: readonly TrustItem[]): TrustGroup[] {
  return TRUST_ORDER.flatMap((kind) => {
    const of = items.filter((i) => i.kind === kind);
    return of.length > 0 ? [{ kind, items: of }] : [];
  });
}
