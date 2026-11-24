// What a chat loaded, as the Extensions views show it (W3-02a; docs/design/extensions.md):
// pure helpers over the extensions sub-store's data, the chat's timeline (use counts) and the
// chat's PolicyView (C8 marks). Nothing here acts or reaches the runtime.

import type {
  ContextReport,
  ExtensionChoices,
  LoadedInit,
  McpServer,
  McpServerView,
  PluginError,
  SkillState,
} from '$lib/chat/events';
import type { MessageKey } from '$lib/i18n/index.svelte';
import { hasEffect } from '$lib/policy/model';
import type { ExtensionChange, InstalledPlugin } from '$lib/runtime/ports';
import type { PolicyView } from '$lib/runtime/types';

/**
 * Mirrors the runtime's `MCP_TOGGLE_LIVE` (`structured/choices.rs`; a desktop test pins that
 * they agree). While true, a server's switch also turns it off or on in the running CLI
 * (W3-02a's `mcp_toggle`, which may persist for the project: V2 checks); false, it only
 * records the chat's choice for the next start, like agents (W3-02b's next-start route).
 */
export const MCP_TOGGLE_LIVE = true;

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
  /** Off for this chat (W3-02b): the chat's choice, whatever the CLI reports. */
  offInChat?: boolean;
}

/**
 * The server rows of a chat: `mcp_status`'s, with a newer init's statuses on top; with the
 * chat's choices (W3-02b), a server it turned off is marked, and listed even when Claude Code
 * no longer reports it (a denied server is not started).
 */
export function serverRows(
  initServers: readonly McpServer[],
  part: { initAt: number; servers: readonly McpServerView[] | null; serversAt: number | null },
  choices?: ExtensionChoices,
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
  if (!choices) return rows;
  for (const r of rows) if (choices.serversOff[r.name] !== undefined) r.offInChat = true;
  for (const [name, project] of Object.entries(choices.serversOff))
    if (!rows.some((r) => r.name === name))
      rows.push({
        name,
        status: 'disabled',
        source: project ? 'project' : null,
        view: null,
        offInChat: true,
      });
  return rows;
}

/** Whether a row still connects (the open view's follow-ups only matter then). */
export const pending = (rows: readonly ServerRow[]): boolean => rows.some((r) => r.status === 'pending');

/** What the composer chip counts: failed servers, servers that need a sign-in, failed plugins. */
export function problemCount(rows: readonly ServerRow[], loaded: LoadedInit | null): number {
  const servers = rows.filter(
    (r) => !r.offInChat && (r.status === 'failed' || r.status === 'needs-auth'),
  ).length;
  return servers + new Set((loaded?.pluginErrors ?? []).map((e) => e.plugin)).size;
}

/** The C8 marks of the chat's PolicyView (read-only, never worked around). */
export interface PolicyMarks {
  /** `managed-mcp.json`, `managedMcpServers`, allowed or denied lists. */
  mcpRestricted: boolean;
  /** `strictPluginOnlyCustomization`, managed `enabledPlugins`. */
  extensionsReadOnly: boolean;
  /**
   * `allowManagedPermissionRulesOnly`: the CLI ignores settings rules, so an agent cannot be
   * turned off for one chat (its deny rule would not apply; W3-02b).
   */
  rulesOnly?: boolean;
}

export function marksOf(view: PolicyView | null | undefined): PolicyMarks {
  return {
    mcpRestricted: hasEffect(view, 'mcpRestricted'),
    extensionsReadOnly: hasEffect(view, 'extensionsReadOnly'),
    rulesOnly: hasEffect(view, 'noRememberRules'),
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

/**
 * The actions a row offers. Turn off / Turn on is the server's per-chat switch (W3-02b, the
 * chat's next starts): with `MCP_TOGGLE_LIVE` it also goes to the running CLI, so it needs the
 * process and a status answer (W3-02a); without, it is the next-start route and is offered for
 * any row, the chat running or not (one line: `next`).
 */
export function rowActions(row: ServerRow, marks: PolicyMarks, running: boolean): RowActions {
  const connector = isConnector({ source: row.source, transport: row.view?.transport ?? null });
  const locked = policyLocked(row, marks);
  const live = running && row.view !== null;
  const off = row.offInChat === true || row.status === 'disabled';
  const next = !MCP_TOGGLE_LIVE || (row.offInChat === true && row.view === null);
  return {
    signIn: live && !off && row.status === 'needs-auth' && !connector,
    connectorSettings: !off && row.status === 'needs-auth' && connector,
    reconnect: live && !off && (row.status === 'failed' || row.status === 'needs-auth'),
    turnOff: (live || next) && !locked && !off,
    turnOn: (live || next) && !locked && off,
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

// ---------------------------------------------------------------------------------------
// Per-chat choices (W3-02b; docs/design/extensions.md "Per-chat choices")
// ---------------------------------------------------------------------------------------

/** How many choices a chat has (the composer chip's second count). */
export function choiceCount(c: ExtensionChoices): number {
  return (
    Object.keys(c.plugins).length +
    Object.keys(c.skills).length +
    Object.keys(c.serversOff).length +
    (c.connectorsOff ? 1 : 0) +
    c.agentsOff.length +
    (c.outputStyle !== null ? 1 : 0)
  );
}

/** One plugin with its switch for this chat. */
export interface PluginChoiceRow extends PluginRow {
  /** `name@marketplace` from the installed list (or the chat's choice); null: unknown. */
  id: string | null;
  /** On in this chat at its next start (the chat's entry, else the account's). */
  on: boolean;
  /** The chat's own entry (null: it follows the account's and the project's settings). */
  chosen: boolean | null;
  /** What the account's settings say (null: not known). */
  accountOn: boolean | null;
  /** A switch is offered: an id is known, not Dardanus's bridge, not the organization's. */
  switchable: boolean;
}

const nameOf = (id: string): string => id.split('@')[0] ?? id;

/**
 * The plugin rows with their switches: what the chat loaded (the bridge last, no switch),
 * then plugins the chat turned off (no longer loaded), then those it may turn on (installed,
 * off in the account's settings). An id comes only from the CLI's installed list or an earlier
 * choice; a plugin is turned on only when it is installed (the runtime checks again).
 */
export function pluginChoiceRows(
  loaded: LoadedInit | null,
  installed: readonly InstalledPlugin[] | null,
  choices: ExtensionChoices,
  marks: PolicyMarks,
): PluginChoiceRow[] {
  const byName = new Map((installed ?? []).map((p) => [p.name, p]));
  const chosenByName = new Map(Object.entries(choices.plugins).map(([id, on]) => [nameOf(id), { id, on }]));
  const row = (base: PluginRow): PluginChoiceRow => {
    const inst = byName.get(base.name);
    const choice = chosenByName.get(base.name);
    const id = inst?.id ?? choice?.id ?? null;
    const chosen = choice?.on ?? null;
    const accountOn = inst ? inst.enabled : base.loaded && chosen === null ? true : null;
    return {
      ...base,
      id,
      chosen,
      accountOn,
      on: chosen ?? accountOn ?? base.loaded,
      switchable: !base.own && id !== null && !marks.extensionsReadOnly,
    };
  };
  const rows = pluginRows(loaded).map(row);
  const own = rows.filter((r) => r.own);
  const out = rows.filter((r) => !r.own);
  const seen = new Set(out.map((r) => r.name));
  for (const [id, on] of Object.entries(choices.plugins)) {
    const name = nameOf(id);
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(row({ name, own: false, path: null, loaded: false, errors: [] }));
    const last = out[out.length - 1];
    if (last) last.on = on;
  }
  for (const p of installed ?? []) {
    if (seen.has(p.name)) continue;
    seen.add(p.name);
    out.push(row({ name: p.name, own: false, path: null, loaded: false, errors: [] }));
  }
  return [...out, ...own];
}

/** The change a plugin switch makes: its entry, or none when it matches the account's. */
export function pluginToggle(row: PluginChoiceRow): ExtensionChange | null {
  if (!row.id) return null;
  const next = !row.on;
  return { kind: 'plugin', id: row.id, on: row.accountOn === next ? null : next };
}

/** A skill a chat can set a state for: not a plugin's or the account's (namespaced). */
export function skillSwitchable(name: string, marks: PolicyMarks): boolean {
  return !marks.extensionsReadOnly && !name.includes(':');
}

/** The skill's state in this chat. */
export const skillState = (name: string, c: ExtensionChoices): SkillState => c.skills[name] ?? 'on';

/** The change a skill's state menu makes (`on` drops the chat's entry). */
export function skillChange(name: string, state: SkillState): ExtensionChange {
  return { kind: 'skill', name, state: state === 'on' ? null : state };
}

/** Skill names the chat set a state for that init no longer lists (an `off` skill is not). */
export function hiddenSkills(listed: readonly string[], c: ExtensionChoices): string[] {
  return Object.keys(c.skills).filter((n) => !listed.includes(n));
}

/** Whether agents can be turned off for this chat (not when the CLI ignores settings rules). */
export const agentsSwitchable = (marks: PolicyMarks): boolean => !marks.rulesOnly;

/** The agents with the chat's off ones that the CLI no longer lists. */
export function agentRows(names: readonly string[], c: ExtensionChoices): { name: string; off: boolean }[] {
  const all = [...names, ...c.agentsOff.filter((n) => !names.includes(n))];
  return all.map((name) => ({ name, off: c.agentsOff.includes(name) }));
}

/** The output styles to pick from: the catalog's, the current one, and the chat's choice. */
export function styleOptions(
  available: readonly string[],
  current: string | null,
  chosen: string | null,
): string[] {
  const out = [...available];
  for (const s of [current, chosen]) if (s && !out.includes(s)) out.push(s);
  return out;
}

/** A snapshot of names a chat loaded, to mark what changed since (rule 11). */
export interface LoadedNames {
  plugins: string[];
  skills: string[];
  agents: string[];
  servers: string[];
}

export function loadedNames(loaded: LoadedInit | null, servers: readonly McpServer[]): LoadedNames {
  return {
    plugins: (loaded?.plugins ?? []).filter((p) => !p.own).map((p) => p.name),
    skills: [...(loaded?.skills ?? [])],
    agents: [...(loaded?.agents ?? [])],
    servers: servers.map((s) => s.name),
  };
}

/**
 * What appeared since the chat's first init in this window that the chat's own choices do not
 * explain (rule 11: the agent can change extensions through its tools, so new ones are marked).
 * A plugin's skills, agents and servers count as explained when the chat turned that plugin on.
 */
export function addedSince(base: LoadedNames | null, now: LoadedNames, c: ExtensionChoices): Set<string> {
  const out = new Set<string>();
  if (!base) return out;
  const chosenOn = Object.entries(c.plugins)
    .filter(([, on]) => on)
    .map(([id]) => nameOf(id));
  const explained = (name: string): boolean =>
    chosenOn.some((p) => name === p || name.startsWith(`${p}:`) || name.startsWith(`plugin:${p}:`));
  const add = (kind: keyof LoadedNames): void => {
    for (const name of now[kind])
      if (!base[kind].includes(name) && !explained(name)) out.add(`${kind}:${name}`);
  };
  add('plugins');
  add('skills');
  add('agents');
  add('servers');
  return out;
}
