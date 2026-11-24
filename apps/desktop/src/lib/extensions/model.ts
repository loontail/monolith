// What a chat loaded, as the Extensions views show it (W3-02a; docs/design/extensions.md):
// pure helpers over the extensions sub-store's data, the chat's timeline (use counts) and the
// chat's PolicyView (C8 marks). Nothing here acts or reaches the runtime.

import type { ContextReport, LoadedInit, McpServer, McpServerView, PluginError } from '$lib/chat/events';
import type { MessageKey } from '$lib/i18n/index.svelte';
import { hasEffect } from '$lib/policy/model';
import type { PolicyView } from '$lib/runtime/types';

/** The account's connector settings: a link-out after the full URL is shown (C12). */
export const CONNECTOR_SETTINGS_URL = 'https://claude.ai/customize/connectors';

export type ServerTone = 'ok' | 'pending' | 'attention' | 'error' | 'off';

export function serverTone(status: string): ServerTone {
  switch (status) {
    case 'connected':
      return 'ok';
    case 'pending':
      return 'pending';
    case 'needs-auth':
      return 'attention';
    case 'disabled':
      return 'off';
    default:
      return 'error';
  }
}

const STATUS: Readonly<Record<string, MessageKey>> = {
  connected: 'extensions.status.connected',
  pending: 'extensions.status.pending',
  'needs-auth': 'extensions.status.needsAuth',
  failed: 'extensions.status.failed',
  disabled: 'extensions.status.disabled',
};

/** A status's label key; an unknown status shows as the CLI named it (null here). */
export function statusKey(status: string): MessageKey | null {
  return STATUS[status] ?? null;
}

const SOURCE: Readonly<Record<string, MessageKey>> = {
  project: 'extensions.source.project',
  local: 'extensions.source.local',
  user: 'extensions.source.user',
  plugin: 'extensions.source.plugin',
  claudeai: 'extensions.source.connector',
  managed: 'extensions.source.organization',
  enterprise: 'extensions.source.organization',
  dynamic: 'extensions.source.chat',
  agent: 'extensions.source.agent',
};

/** A server's source chip (neutral words, C6); null for an unknown source. */
export function sourceKey(source: string | null): MessageKey | null {
  return source ? (SOURCE[source] ?? null) : null;
}

/**
 * Whether a server's sign-in runs in the chat's folder (a `project` or `local` server, after
 * the folder's trust) rather than in the account's own folder (the runtime decides; this is
 * the dialog's note).
 */
export function needsProjectFolder(scope: string | null, source: string | null): boolean {
  const s = scope ?? source;
  return s === 'project' || s === 'local';
}

/** An account connector: signed in from the account's settings, not locally. */
export function isConnector(s: Pick<McpServerView, 'source' | 'transport'>): boolean {
  return s.source === 'claudeai' || s.transport === 'claudeai-proxy';
}

/** One server row: the latest `mcp_status` row, or init's when none was read. */
export interface ServerRow {
  name: string;
  status: string;
  source: string | null;
  /** The details of `mcp_status`; null when only init reported the server. */
  view: McpServerView | null;
}

/** The server rows of a chat: `mcp_status`'s, with a newer init's statuses on top. */
export function serverRows(
  initServers: readonly McpServer[],
  part: { initAt: number; servers: readonly McpServerView[] | null; serversAt: number | null },
): ServerRow[] {
  const initNewer = part.serversAt === null || part.initAt > part.serversAt;
  const byName = new Map(initServers.map((s) => [s.name, s]));
  const rows: ServerRow[] = (part.servers ?? []).map((view) => {
    const init = initNewer ? byName.get(view.name) : undefined;
    return {
      name: view.name,
      status: init?.status || view.status,
      source: view.source ?? init?.source ?? null,
      view,
    };
  });
  for (const s of initServers)
    if (!rows.some((r) => r.name === s.name))
      rows.push({ name: s.name, status: s.status, source: s.source, view: null });
  return rows;
}

/** Whether a row still connects (the open view's follow-ups only matter then). */
export const pending = (rows: readonly ServerRow[]): boolean => rows.some((r) => r.status === 'pending');

/** What the composer chip counts: failed servers, servers that need a sign-in, failed plugins. */
export function problemCount(rows: readonly ServerRow[], loaded: LoadedInit | null): number {
  const servers = rows.filter((r) => r.status === 'failed' || r.status === 'needs-auth').length;
  return servers + new Set((loaded?.pluginErrors ?? []).map((e) => e.plugin)).size;
}

/** The C8 marks of the chat's PolicyView (read-only, never worked around). */
export interface PolicyMarks {
  /** `managed-mcp.json`, `managedMcpServers`, allowed or denied lists. */
  mcpRestricted: boolean;
  /** `strictPluginOnlyCustomization`, managed `enabledPlugins`. */
  extensionsReadOnly: boolean;
}

export function marksOf(view: PolicyView | null | undefined): PolicyMarks {
  return {
    mcpRestricted: hasEffect(view, 'mcpRestricted'),
    extensionsReadOnly: hasEffect(view, 'extensionsReadOnly'),
  };
}

/** The policy owns this server: no Turn off (managed servers, or plugin servers when plugins are read-only). */
export function policyLocked(row: Pick<ServerRow, 'source'>, marks: PolicyMarks): boolean {
  if (row.source === 'managed' || row.source === 'enterprise') return marks.mcpRestricted;
  if (row.source === 'plugin') return marks.extensionsReadOnly;
  return false;
}

/** The actions a row offers, each a click. */
export interface RowActions {
  signIn: boolean;
  connectorSettings: boolean;
  reconnect: boolean;
  turnOff: boolean;
  turnOn: boolean;
}

export function rowActions(row: ServerRow, marks: PolicyMarks, running: boolean): RowActions {
  const connector = isConnector({ source: row.source, transport: row.view?.transport ?? null });
  const locked = policyLocked(row, marks);
  const live = running && row.view !== null;
  return {
    signIn: live && row.status === 'needs-auth' && !connector,
    connectorSettings: row.status === 'needs-auth' && connector,
    reconnect: live && (row.status === 'failed' || row.status === 'needs-auth'),
    turnOff: live && !locked && row.status !== 'disabled',
    turnOn: live && !locked && row.status === 'disabled',
  };
}

type Item = { kind: string };

/** Every item of a timeline, nested ones (subagents, forked skills) included. */
function* walk(items: readonly Item[]): Generator<Item> {
  for (const item of items) {
    yield item;
    const children = (item as { children?: readonly Item[] }).children;
    if (children?.length) yield* walk(children);
  }
}

/** How often this chat called each server's tools, by server name (the rows' tool lists first). */
export function mcpUses(items: readonly Item[], rows: readonly ServerRow[]): Map<string, number> {
  const byTool = new Map<string, string>();
  for (const r of rows) for (const t of r.view?.tools ?? []) byTool.set(t.qualified, r.name);
  const out = new Map<string, number>();
  for (const item of walk(items)) {
    if (item.kind !== 'tool') continue;
    const tool = item as unknown as { name: string; mcpServer: string | null; toolKind: string };
    if (tool.toolKind !== 'mcp' && !tool.name.startsWith('mcp__')) continue;
    const server = byTool.get(tool.name) ?? tool.mcpServer;
    if (server) out.set(server, (out.get(server) ?? 0) + 1);
  }
  return out;
}

/** How often this chat used each skill (`Skill` calls) and agent (subagent blocks). */
export function namedUses(items: readonly Item[]): {
  skills: Map<string, number>;
  agents: Map<string, number>;
} {
  const skills = new Map<string, number>();
  const agents = new Map<string, number>();
  for (const item of walk(items)) {
    if (item.kind === 'tool') {
      const tool = item as unknown as { name: string; input: unknown };
      const skill = (tool.input as { skill?: unknown } | null)?.skill;
      if (tool.name === 'Skill' && typeof skill === 'string') skills.set(skill, (skills.get(skill) ?? 0) + 1);
    } else if (item.kind === 'subagent') {
      const agent = (item as unknown as { agentType: string }).agentType;
      if (agent) agents.set(agent, (agents.get(agent) ?? 0) + 1);
    }
  }
  return { skills, agents };
}

/** One plugin row: loaded or failed, with its load errors. Dardanus's bridge comes last. */
export interface PluginRow {
  name: string;
  own: boolean;
  path: string | null;
  loaded: boolean;
  errors: PluginError[];
}

/** The plugin rows of an init; the bridge row only when the chat loaded it (L20). */
export function pluginRows(loaded: LoadedInit | null): PluginRow[] {
  if (!loaded) return [];
  const rows: PluginRow[] = loaded.plugins.map((p) => ({
    name: p.name,
    own: p.own,
    path: p.path,
    loaded: true,
    errors: loaded.pluginErrors.filter((e) => e.plugin === p.name),
  }));
  for (const e of loaded.pluginErrors) {
    const row = rows.find((r) => r.name === e.plugin);
    if (!row) rows.push({ name: e.plugin, own: false, path: e.path, loaded: false, errors: [e] });
  }
  return [...rows.filter((r) => !r.own), ...rows.filter((r) => r.own)];
}

export type SkillSource = 'project' | 'user' | 'plugin' | 'account' | 'other';

export interface SkillRow {
  name: string;
  tokens: number | null;
  plugin: string | null;
}

export interface SkillGroup {
  source: SkillSource;
  skills: SkillRow[];
}

const SKILL_SOURCES: readonly SkillSource[] = ['project', 'user', 'plugin', 'account', 'other'];

/** A skill's source: the breakdown's (`projectSettings`, `userSettings`, `plugin`), else its name. */
function skillSource(name: string, reported: string | null): SkillSource {
  if (reported === 'projectSettings' || reported === 'localSettings') return 'project';
  if (reported === 'userSettings') return 'user';
  if (reported === 'plugin') return 'plugin';
  if (name.startsWith('anthropic-skills:')) return 'account';
  if (name.includes(':')) return 'plugin';
  return 'other';
}

/** Init's skills grouped by source, with tokens once a Usage view read the breakdown. */
export function skillGroups(names: readonly string[], report: ContextReport | null): SkillGroup[] {
  const items = report?.skills.items ?? [];
  const groups = new Map<SkillSource, SkillRow[]>();
  const add = (source: SkillSource, row: SkillRow): void => {
    const list = groups.get(source) ?? [];
    if (!list.some((r) => r.name === row.name)) list.push(row);
    groups.set(source, list);
  };
  for (const name of names) {
    const item = items.find((i) => i.name === name);
    add(skillSource(name, item?.source ?? null), {
      name,
      tokens: item?.tokens ?? null,
      plugin: item?.pluginName ?? null,
    });
  }
  for (const item of items)
    if (!names.includes(item.name))
      add(skillSource(item.name, item.source), {
        name: item.name,
        tokens: item.tokens,
        plugin: item.pluginName,
      });
  return SKILL_SOURCES.flatMap((source) => {
    const skills = groups.get(source);
    return skills?.length ? [{ source, skills }] : [];
  });
}

/** "N not listed to Claude": skills the budget left out of the listing, when the breakdown says. */
export function notListed(report: ContextReport | null): number | null {
  const total = report?.skills.total;
  const included = report?.skills.included;
  return total !== null &&
    total !== undefined &&
    included !== null &&
    included !== undefined &&
    total > included
    ? total - included
    : null;
}
