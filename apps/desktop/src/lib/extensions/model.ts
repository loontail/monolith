// What a chat's MCP servers are, as the timeline's rows show them: pure helpers over the extensions
// sub-store's data. The Context panel builds on them ($lib/context/model). Nothing here acts or
// reaches the runtime.

import type { McpServer, McpServerView } from '$lib/chat/events';
import type { MessageKey } from '$lib/i18n/index.svelte';

/** The account's connector settings: a link-out after the full URL is shown (hard constraint 12). */
export const CONNECTOR_SETTINGS_URL = 'https://claude.ai/customize/connectors';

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

/** A server's source chip (neutral words, hard constraint 6); null for an unknown source. */
export function sourceKey(source: string | null): MessageKey | null {
  return source ? (SOURCE[source] ?? null) : null;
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
