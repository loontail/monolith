// Add, Plugin as plain functions (docs/design/redesign/context-tools.md 2.8): what the marketplaces
// offer that a search finds, the publisher's word, a command as it reads, and the option values a form
// sends. Nothing here calls anything.

import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { CatalogEntry, LibraryMarketplace, LibraryPreview, MarketplaceTier } from './port';

/** The official marketplace: what "Add the official one" adds. */
export const OFFICIAL_SOURCE = 'anthropics/claude-plugins-official';

/** The publisher's tier as a word (constraint 6: neutral words, the names stay data). */
export const TIER_KEY: Readonly<Record<MarketplaceTier, MessageKey>> = {
  official: 'tools.tier.official',
  community: 'tools.tier.community',
  account: 'tools.tier.account',
  thirdParty: 'tools.tier.thirdParty',
};

const words = (text: string) => text.toLowerCase().split(/\s+/u).filter(Boolean);

/** What a search shows of `marketplace` (null: all): every word in the name, marketplace or
 * description; deprecated entries are left out. */
export function searchCatalog(
  entries: readonly CatalogEntry[],
  query: string,
  marketplace: string | null,
): CatalogEntry[] {
  const q = words(query);
  return entries
    .filter((e) => !e.deprecated && (marketplace === null || e.marketplace === marketplace))
    .filter((e) => {
      const hay = `${e.name} ${e.marketplace} ${e.description ?? ''}`.toLowerCase();
      return q.every((w) => hay.includes(w));
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.pluginId.localeCompare(b.pluginId));
}

/** Where a marketplace's change, or a plugin of it, comes from: the marketplace's source and place
 * (its pinned ref too), and how the plugin is fetched when that is not from the marketplace itself. */
export function sourceText(
  t: (key: MessageKey, params?: Params) => string,
  marketplace: Pick<LibraryMarketplace, 'name' | 'source' | 'location' | 'gitRef'>,
  sourceKind: string | null,
): string {
  const where = [marketplace.source, marketplace.location, marketplace.gitRef].filter((p) => !!p).join(' ');
  const from = t('tools.review.source', { name: marketplace.name, source: where });
  return sourceKind && sourceKind !== 'path'
    ? `${from} ${t('tools.review.fetched', { kind: sourceKind })}`
    : from;
}

/** A command as it reads, quoted only for reading (it never goes through a shell). */
export function commandLine(p: Pick<LibraryPreview, 'program' | 'args'>): string {
  const show = (a: string) => (a !== '' && !/[\s"'`]/u.test(a) ? a : JSON.stringify(a));
  return [p.program, ...p.args].map(show).join(' ');
}

/** The option values a form sends: only what the user filled in or changed. */
export function changedValues(
  options: readonly { key: string; sensitive: boolean; value: string | null }[],
  typed: Readonly<Record<string, string>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const o of options) {
    const v = typed[o.key];
    if (v === undefined) continue;
    // An empty sensitive field keeps the saved value; the form never shows it.
    if (o.sensitive ? v !== '' : v !== (o.value ?? '')) out[o.key] = v;
  }
  return out;
}
