// What the library shows, as plain functions (W4-06; docs/design/extensions.md "Library"):
// search, who turned a plugin on, what a change did to the lists, and what changed outside
// Monolith. Nothing here calls anything.

import type { MessageKey } from '$lib/i18n/index.svelte';
import type {
  CatalogEntry,
  LibraryAction,
  LibraryLists,
  LibraryOutcome,
  LibraryPlugin,
  LibraryPreview,
  LibraryScope,
  MarketplaceTier,
  SettingSwitch,
} from './port';

/**
 * V2 (W3-09) shows whether the CLI's lists make no network request. Until then they load on a
 * click only (roadmap W4-06). Mirrors the adapter's `extcli::LISTS_OFFLINE_VERIFIED`; a
 * desktop test pins it.
 */
export const LISTS_OFFLINE_VERIFIED = false;

/** The official marketplace, offered once per account. */
export const OFFICIAL_SOURCE = 'anthropics/claude-plugins-official';
export const OFFICIAL_NAME = 'claude-plugins-official';

export const LIBRARY_TABS = [
  { id: 'library', label: 'library.tab.library' },
  { id: 'plugins', label: 'library.tab.plugins' },
  { id: 'marketplaces', label: 'library.tab.marketplaces' },
  { id: 'servers', label: 'library.tab.servers' },
  { id: 'skills', label: 'library.tab.skills' },
  { id: 'agents', label: 'library.tab.agents' },
  { id: 'commands', label: 'library.tab.commands' },
  { id: 'styles', label: 'library.tab.styles' },
  { id: 'hooks', label: 'library.tab.hooks' },
] as const satisfies readonly { id: string; label: MessageKey }[];
export type LibraryTab = (typeof LIBRARY_TABS)[number]['id'];

/** The file kinds each files tab lists. */
export const TAB_KINDS: Partial<Readonly<Record<LibraryTab, readonly string[]>>> = {
  skills: ['skill'],
  agents: ['agent'],
  commands: ['command', 'workflow'],
  styles: ['outputStyle'],
};

export const TIER_KEY: Readonly<Record<MarketplaceTier, MessageKey>> = {
  official: 'library.tier.official',
  community: 'library.tier.community',
  account: 'library.tier.account',
  thirdParty: 'library.tier.thirdParty',
};

const SCOPE_KEY: Readonly<Record<string, MessageKey>> = {
  user: 'library.scope.user',
  project: 'library.scope.project',
  local: 'library.scope.local',
  managed: 'library.scope.managed',
  synced: 'library.scope.synced',
  session: 'library.scope.session',
};

/** The neutral word for a CLI scope, or null (shown as the CLI says). */
export function scopeKey(scope: string | null): MessageKey | null {
  return scope ? (SCOPE_KEY[scope] ?? null) : null;
}

/** The scope a change of an installed plugin names, or null when it is not the user's. */
export function changeScope(plugin: Pick<LibraryPlugin, 'scope'>): LibraryScope | null {
  return plugin.scope === 'user' || plugin.scope === 'project' || plugin.scope === 'local'
    ? plugin.scope
    : null;
}

/** A plugin Monolith does not change: the organization's, the account's synced, a folder's. */
export function readOnlyPlugin(plugin: Pick<LibraryPlugin, 'scope' | 'origin'>): boolean {
  return changeScope(plugin) === null || plugin.origin === 'skills-dir' || plugin.origin === 'inline';
}

const words = (text: string) => text.toLowerCase().split(/\s+/u).filter(Boolean);

/** The catalog rows a search shows: every word in the name, marketplace or description. */
export function searchCatalog(
  entries: readonly CatalogEntry[],
  query: string,
  deprecated: boolean,
): CatalogEntry[] {
  const q = words(query);
  return entries
    .filter((e) => deprecated || !e.deprecated)
    .filter((e) => {
      const hay = `${e.name} ${e.marketplace} ${e.description ?? ''}`.toLowerCase();
      return q.every((w) => hay.includes(w));
    })
    .sort(
      (a, b) =>
        (b.installCount ?? -1) - (a.installCount ?? -1) ||
        a.name.localeCompare(b.name) ||
        a.pluginId.localeCompare(b.pluginId),
    );
}

/** "412", "97.3k", "184k", "1.2M". */
export function countLabel(n: number): string {
  if (n < 1000) return String(n);
  const short = (v: number) => String(v >= 100 ? Math.round(v) : Math.round(v * 10) / 10);
  return n < 999_500 ? `${short(n / 1000)}k` : `${short(n / 1_000_000)}M`;
}

const PRECEDENCE = ['local', 'project', 'user'] as const;

/** Which settings file decides whether a plugin is on (the strongest that names it). */
export function enabledBy(
  id: string,
  switches: readonly SettingSwitch[],
): { scope: (typeof PRECEDENCE)[number]; on: boolean } | null {
  for (const scope of PRECEDENCE) {
    const s = switches.find((x) => x.key === 'enabledPlugins' && x.scope === scope && x.name === id);
    if (s) return { scope, on: s.value === 'true' };
  }
  return null;
}

/** The command a preview shows, quoted only for reading (it never goes through a shell). */
export function commandWords(p: Pick<LibraryPreview, 'program' | 'args'>): string[] {
  const show = (a: string) => (a !== '' && !/[\s"'`]/u.test(a) ? a : JSON.stringify(a));
  return [p.program, ...p.args].map(show);
}

export function commandLine(p: Pick<LibraryPreview, 'program' | 'args'>): string {
  return commandWords(p).join(' ');
}

/** The lists after a change Monolith made, without asking the CLI again. */
export function applyOutcome(
  lists: LibraryLists,
  action: LibraryAction,
  outcome: LibraryOutcome,
): LibraryLists {
  if (!outcome.ok) return lists;
  const same = (p: LibraryPlugin, id: string, scope: string) => p.id === id && p.scope === scope;
  switch (action.kind) {
    case 'install': {
      if (lists.installed.some((p) => same(p, action.id, action.scope))) return lists;
      const entry = lists.available.find((e) => e.pluginId === action.id);
      const [name = action.id, origin = ''] = action.id.split('@');
      const row: LibraryPlugin = {
        id: action.id,
        name,
        origin,
        scope: action.scope,
        version: entry?.version ?? null,
        enabled: true,
        errors: [],
        errorCount: 0,
        noteCount: 0,
        hasUserConfig: (outcome.unsetOptionCount ?? 0) > 0,
        projectEnabled: null,
        installedAt: null,
        lastUpdated: null,
        mcpServers: [],
      };
      return {
        ...lists,
        installed: [...lists.installed, row],
        available: lists.available.filter((e) => e.pluginId !== action.id),
      };
    }
    case 'uninstall':
      return { ...lists, installed: lists.installed.filter((p) => !same(p, action.id, action.scope)) };
    case 'enable':
    case 'disable':
      return {
        ...lists,
        installed: lists.installed.map((p) =>
          same(p, action.id, action.scope) ? { ...p, enabled: action.kind === 'enable' } : p,
        ),
      };
    case 'marketplaceRemove':
      return {
        ...lists,
        marketplaces: lists.marketplaces.filter((m) => m.name !== action.name),
        available: lists.available.filter((e) => e.marketplace !== action.name),
        installed: lists.installed.filter((p) => p.origin !== action.name),
      };
    // What an added or refreshed marketplace offers is known only to the CLI: the view says so.
    case 'marketplaceAdd':
    case 'marketplaceUpdate':
      return lists;
  }
}

export type Change = 'added' | 'removed' | 'version' | 'switched';

/**
 * What differs between two lists that Monolith did not change itself (research §4.6 rule 11:
 * an agent can change extensions through a shell). `own`: what changes made here named.
 */
export function outsideChanges(
  before: LibraryLists,
  after: LibraryLists,
  own: ReadonlySet<string>,
): Map<string, Change> {
  const key = (p: LibraryPlugin) => `${p.id}\n${p.scope ?? ''}`;
  const was = new Map(before.installed.map((p) => [key(p), p]));
  const out = new Map<string, Change>();
  for (const p of after.installed) {
    const old = was.get(key(p));
    was.delete(key(p));
    if (own.has(p.id)) continue;
    if (!old) out.set(p.id, 'added');
    else if (old.version !== p.version) out.set(p.id, 'version');
    else if (old.enabled !== p.enabled) out.set(p.id, 'switched');
  }
  for (const p of was.values()) if (!own.has(p.id) && !out.has(p.id)) out.set(p.id, 'removed');
  const markets = new Set(before.marketplaces.map((m) => m.name));
  for (const m of after.marketplaces)
    if (!markets.has(m.name) && !own.has(`@${m.name}`)) out.set(`@${m.name}`, 'added');
  return out;
}

/** What a change names (marketplaces as `@name`), for `outsideChanges`' `own`. */
export function ownIds(action: LibraryAction, outcome: LibraryOutcome): string[] {
  switch (action.kind) {
    case 'marketplaceAdd':
      return outcome.marketplace ? [`@${outcome.marketplace}`] : [];
    case 'marketplaceRemove':
    case 'marketplaceUpdate':
      return [`@${action.name}`, ...outcome.uninstalled];
    default:
      return [action.id];
  }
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
