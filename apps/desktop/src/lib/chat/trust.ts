// What the trust dialog lists (docs/design/chat-structured.md 1): the folder's items in two
// sections (amendments 4.4), what runs in chats now and what applies only once Claude Code
// itself trusts the folder, each by kind, in the order a reader should weigh them (what
// runs on its own first).

import type { TrustApplies, TrustItem, TrustItemKind } from '$lib/runtime/types';

export const TRUST_ORDER: readonly TrustItemKind[] = [
  'helper',
  'hook',
  'injected',
  'mcpServer',
  'mcpSetting',
  'plugin',
  'env',
  'sessionMod',
  'skill',
  'command',
  'agent',
  'workflow',
  'outputStyle',
  'rule',
  'instructions',
  'unreadable',
  'other',
];

export interface TrustGroup {
  kind: TrustItemKind;
  items: TrustItem[];
}

export interface TrustSection {
  applies: TrustApplies;
  groups: TrustGroup[];
}

export function trustGroups(items: readonly TrustItem[]): TrustGroup[] {
  return TRUST_ORDER.flatMap((kind) => {
    const of = items.filter((i) => i.kind === kind);
    return of.length > 0 ? [{ kind, items: of }] : [];
  });
}

/** The two sections, "runs now" first; an empty one is left out. */
export function trustSections(items: readonly TrustItem[]): TrustSection[] {
  return (['now', 'cliTrust'] as const).flatMap((applies) => {
    const groups = trustGroups(items.filter((i) => i.applies === applies));
    return groups.length > 0 ? [{ applies, groups }] : [];
  });
}

/** Flags the dialog shows as a chip, in this order (the rest is in the detail line). */
export const TRUST_CHIPS: readonly string[] = [
  'tooLarge',
  'badHeader',
  'unreadable',
  'protected',
  'truncated',
  'injected',
  'allowedTools',
  'hooks',
  'permissionMode',
  'mcpServers',
  'contextFork',
  'symlink',
  'headersHelper',
  'off',
  'parent',
  'nested',
];

/** The flags of `item` that get a chip, in [`TRUST_CHIPS`] order. */
export function trustChips(item: TrustItem): string[] {
  return TRUST_CHIPS.filter((f) => item.flags.includes(f));
}

/** Chips that ask for attention (what runs, or what could not be checked). */
export const ATTENTION_CHIPS: ReadonlySet<string> = new Set([
  'tooLarge',
  'badHeader',
  'unreadable',
  'protected',
  'truncated',
  'injected',
  'allowedTools',
  'hooks',
  'permissionMode',
  'mcpServers',
  'symlink',
  'off',
]);
