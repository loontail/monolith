// What the chat's CLI has loaded (chat-structured.md 2; docs/design/extensions.md): its MCP
// servers (from init, and in detail from `mcp_status`), plugins and their load errors,
// skills, agents, output styles, and the slash commands of the `/` menu. Data to show only:
// nothing here acts (constraint 11).

import type { Value } from '$lib/ipc/client';
import { list, num, obj, str, strings, text, type Obj } from './read';
import type { EventParsers } from './registry';

/** An MCP server as init reports it. */
export interface McpServer {
  name: string;
  status: string;
  /** `project`, `user`, `local`, `plugin`, `claudeai`, `managed`, … when the CLI said. */
  source: string | null;
}

/** A slash command the CLI offers (from `initialize` or `system/commands_changed`). */
export interface SlashCommand {
  name: string;
  description: string | null;
  argumentHint: string | null;
  aliases?: string[];
  builtin?: boolean;
  /** `builtin`, `mcpPrompt`, `account`, `plugin` or `custom` (W3-02a; W3-02c groups by it). */
  origin?: string | null;
}

/** One tool of an MCP server (`mcp_status`). */
export interface McpTool {
  name: string;
  /** The name the model calls: `mcp__<server>__<tool>`. */
  qualified: string;
  readOnly: boolean | null;
  destructive: boolean | null;
  openWorld: boolean | null;
  hasUi: boolean;
}

/** An MCP server as `mcp_status` reports it, its config reduced to names (C2). */
export interface McpServerView {
  name: string;
  status: string;
  source: string | null;
  scope: string | null;
  transport: string | null;
  /** The program's basename and argument count, or the URL's origin. */
  program: string | null;
  argCount: number | null;
  origin: string | null;
  envNames: string[];
  headerNames: string[];
  hasHeadersHelper: boolean;
  serverInfo: { name: string | null; version: string | null } | null;
  error: string | null;
  tools: McpTool[];
}

export interface LoadedPlugin {
  name: string;
  /** Dardanus's own bridge (observe-only). */
  own: boolean;
  path: string | null;
}

export interface PluginError {
  plugin: string;
  type: string | null;
  message: string | null;
  path: string | null;
}

/** What an init lists besides tools and commands (W3-02a). */
export interface LoadedInit {
  plugins: LoadedPlugin[];
  pluginErrors: PluginError[];
  skills: string[];
  agents: string[];
  terminalCommands: string[];
  outputStyle: string | null;
  fastModeState: string | null;
}

export interface CatalogAgent {
  name: string;
  description: string | null;
  model: string | null;
}

/** The `initialize` catalog: agents and output styles. */
export interface SessionCatalog {
  agents: CatalogAgent[];
  outputStyle: string | null;
  outputStyles: string[];
  fastModeState: string | null;
}

/** How a skill is offered in one chat (the CLI's `skillOverrides` states; W3-02b). */
export type SkillState = 'on' | 'name-only' | 'user-invocable-only' | 'off';

export const SKILL_STATES: readonly SkillState[] = ['on', 'name-only', 'user-invocable-only', 'off'];

/**
 * A chat's own extension choices (W3-02b; docs/design/extensions.md "Per-chat choices"):
 * restrictions and selections of what the account has, written into each launch's settings.
 */
export interface ExtensionChoices {
  /** Plugins off (false) or on (true) for this chat, by id (`name@marketplace`). */
  plugins: Readonly<Record<string, boolean>>;
  skills: Readonly<Record<string, SkillState>>;
  /** MCP servers off for this chat (true: a project `.mcp.json` server). */
  serversOff: Readonly<Record<string, boolean>>;
  connectorsOff: boolean;
  agentsOff: readonly string[];
  outputStyle: string | null;
}

export const EMPTY_CHOICES: Readonly<ExtensionChoices> = Object.freeze({
  plugins: {},
  skills: {},
  serversOff: {},
  connectorsOff: false,
  agentsOff: [],
  outputStyle: null,
});

/** A chat's choices from an event or an answer (unknown entries dropped). */
export function choicesOf(v: Value | undefined): ExtensionChoices {
  const o = obj(v);
  if (!o) return EMPTY_CHOICES;
  const record = <T>(raw: Value | undefined, keep: (x: Value) => T | null): Record<string, T> => {
    const r = obj(raw);
    const out: Record<string, T> = {};
    if (r)
      for (const [k, x] of Object.entries(r)) {
        const kept = keep(x);
        if (kept !== null) out[k] = kept;
      }
    return out;
  };
  return {
    plugins: record(o.plugins, (x) => (typeof x === 'boolean' ? x : null)),
    skills: record(o.skills, (x) => (SKILL_STATES.includes(x as SkillState) ? (x as SkillState) : null)),
    serversOff: record(o.serversOff, (x) => (typeof x === 'boolean' ? x : null)),
    connectorsOff: o.connectorsOff === true,
    agentsOff: strings(o.agentsOff),
    outputStyle: str(o.outputStyle),
  };
}

export type ExtensionsEvent =
  | { type: 'commands'; commands: SlashCommand[] }
  | { type: 'mcpStatus'; servers: McpServerView[]; trigger: string | null }
  | { type: 'catalog'; catalog: SessionCatalog }
  /** W3-02b: the chat's choices after a click; `applied`: `now`, `nextStart` or `held`. */
  | {
      type: 'extensionChoices';
      choices: ExtensionChoices;
      applied: string;
      pending: boolean;
      kind: string | null;
      name: string | null;
    }
  /** W3-02b: a Reload, or the held dialog's "Apply now"; output styles bring their list. */
  | {
      type: 'extensionsReloaded';
      what: string;
      held: boolean;
      outputStyle: string | null;
      outputStyles: string[] | null;
    };

const bool = (v: Obj | null, key: string): boolean | null =>
  typeof v?.[key] === 'boolean' ? (v[key] as boolean) : null;

/** Init's `mcpServers` rows. */
export function initServersOf(v: Value | undefined): McpServer[] {
  return list(v).flatMap((raw) => {
    const s = obj(raw);
    return s && str(s.name) ? [{ name: text(s.name), status: text(s.status), source: str(s.source) }] : [];
  });
}

/** Init's extension lists (`loadedPlugins`, `pluginErrors`, `skills`, …). */
export function loadedOf(p: Obj): LoadedInit {
  return {
    plugins: list(p.loadedPlugins).flatMap((raw) => {
      const o = obj(raw);
      const name = str(o?.name);
      return o && name ? [{ name, own: o.own === true, path: str(o.path) }] : [];
    }),
    pluginErrors: list(p.pluginErrors).flatMap((raw) => {
      const o = obj(raw);
      const plugin = str(o?.plugin);
      return o && plugin ? [{ plugin, type: str(o.type), message: str(o.message), path: str(o.path) }] : [];
    }),
    skills: strings(p.skills),
    agents: strings(p.agents),
    terminalCommands: strings(p.terminalSlashCommands),
    outputStyle: str(p.outputStyle),
    fastModeState: str(p.fastModeState),
  };
}

/** One `mcpStatusChanged` row. */
export function serverViewOf(raw: Value | undefined): McpServerView | null {
  const s = obj(raw);
  const name = str(s?.name);
  if (!s || !name) return null;
  const endpoint = obj(s.endpoint);
  const info = obj(s.serverInfo);
  return {
    name,
    status: text(s.status) || 'other',
    source: str(s.source),
    scope: str(s.scope),
    transport: str(s.transport),
    program: str(endpoint?.program),
    argCount: num(endpoint?.argCount),
    origin: str(endpoint?.origin),
    envNames: strings(s.envNames),
    headerNames: strings(s.headerNames),
    hasHeadersHelper: s.hasHeadersHelper === true,
    serverInfo: info ? { name: str(info.name), version: str(info.version) } : null,
    error: str(s.error),
    tools: list(s.tools).flatMap((t) => {
      const o = obj(t);
      const tool = str(o?.name);
      return o && tool
        ? [
            {
              name: tool,
              qualified: str(o.qualified) ?? tool,
              readOnly: bool(o, 'readOnly'),
              destructive: bool(o, 'destructive'),
              openWorld: bool(o, 'openWorld'),
              hasUi: o.hasUi === true,
            },
          ]
        : [];
    }),
  };
}

export const extensionParsers: EventParsers<ExtensionsEvent> = {
  commandsChanged: ({ p, base }) => ({
    ...base,
    type: 'commands',
    commands: list(p.commands).flatMap((raw): SlashCommand[] => {
      if (typeof raw === 'string') return [{ name: raw, description: null, argumentHint: null }];
      const c = obj(raw);
      const name = str(c?.name);
      if (!name) return [];
      const aliases = strings(c?.aliases);
      const origin = str(c?.origin);
      return [
        {
          name,
          description: str(c?.description),
          argumentHint: str(c?.argumentHint),
          // W3-02a: only what the CLI said (W3-02c groups by origin).
          ...(aliases.length > 0 ? { aliases } : {}),
          ...(c?.builtin === true ? { builtin: true } : {}),
          ...(origin ? { origin } : {}),
        },
      ];
    }),
  }),
  mcpStatusChanged: ({ p, base }) => ({
    ...base,
    type: 'mcpStatus',
    servers: list(p.servers).flatMap((raw) => serverViewOf(raw) ?? []),
    trigger: str(p.trigger),
  }),
  sessionCatalogChanged: ({ p, base }) => ({
    ...base,
    type: 'catalog',
    catalog: {
      agents: list(p.agents).flatMap((raw) => {
        const a = obj(raw);
        const name = str(a?.name);
        return name ? [{ name, description: str(a?.description), model: str(a?.model) }] : [];
      }),
      outputStyle: str(p.outputStyle),
      outputStyles: strings(p.availableOutputStyles),
      fastModeState: str(p.fastModeState),
    },
  }),
  extensionChoicesChanged: ({ p, base }) => ({
    ...base,
    type: 'extensionChoices',
    choices: choicesOf(p.choices),
    applied: text(p.applied) || 'nextStart',
    pending: p.pending === true,
    kind: str(p.kind),
    name: str(p.name),
  }),
  extensionsReloaded: ({ p, base }) => ({
    ...base,
    type: 'extensionsReloaded',
    what: text(p.what),
    held: p.held === true,
    outputStyle: str(p.outputStyle),
    outputStyles: Array.isArray(p.availableOutputStyles) ? strings(p.availableOutputStyles) : null,
  }),
};
