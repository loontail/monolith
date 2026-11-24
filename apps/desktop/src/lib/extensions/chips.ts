// Which extension did what, as the timeline's rows show it (W3-02c; extensions §5 E;
// docs/design/extensions.md): the MCP server and its source on an MCP tool row, the plugin
// (or other source) of a used skill, the source of a subagent. Pure helpers over what the
// chat already received (init, `mcp_status`, a context breakdown a Usage view read); a
// source nothing reported is left out, never guessed. Neutral words (C6).

import type { ContextReport } from '$lib/chat/events';
import type { MessageKey } from '$lib/i18n/index.svelte';
import { sourceKey, type ServerRow } from './model';

/** A source label: a message key, with the plugin's name when it names one. */
export interface SourceLabel {
  key: MessageKey;
  name?: string;
}

/** A plugin's MCP server: `plugin:<plugin>:<server>`. */
export function pluginServer(name: string): { plugin: string; server: string } | null {
  const m = /^plugin:([^:]+):(.+)$/u.exec(name);
  return m?.[1] && m[2] ? { plugin: m[1], server: m[2] } : null;
}

/** The chip of an MCP tool row: the server's short name and where the server comes from. */
export interface ServerChip {
  /** The server's own name (a plugin server without its `plugin:<p>:` part). */
  name: string;
  /** The server's full name, as the CLI reports it. */
  full: string;
  source: SourceLabel | null;
}

/**
 * An MCP server's chip: its source from the chat's server rows (`mcp_status`, else init),
 * a plugin server's plugin from its name.
 */
export function serverChip(server: string, rows: readonly Pick<ServerRow, 'name' | 'source'>[]): ServerChip {
  const plugin = pluginServer(server);
  const source = rows.find((r) => r.name === server)?.source ?? (plugin ? 'plugin' : null);
  const key = source === 'plugin' ? null : sourceKey(source);
  return {
    name: plugin?.server ?? server,
    full: server,
    source:
      source === 'plugin'
        ? plugin
          ? { key: 'extensions.chip.plugin', name: plugin.plugin }
          : { key: 'extensions.source.plugin' }
        : key
          ? { key }
          : null,
  };
}

type SourceKind = 'plugin' | 'account' | 'project' | 'user' | 'organization' | 'chat' | 'builtin';

/** A settings source of a context breakdown (`projectSettings`, `plugin`, …) as a kind. */
function settingSource(source: string | null | undefined): Exclude<SourceKind, 'account'> | null {
  switch (source) {
    case 'projectSettings':
    case 'localSettings':
      return 'project';
    case 'userSettings':
      return 'user';
    case 'policySettings':
      return 'organization';
    case 'flagSettings':
    case 'cliArg':
    case 'session':
      return 'chat';
    case 'plugin':
      return 'plugin';
    case 'built-in':
    case 'builtin':
      return 'builtin';
    default:
      return null;
  }
}

const ACCOUNT_PREFIX = 'anthropic-skills:';

/** A namespaced name `<plugin>:<name>` split in two, or null for a plain name. */
function namespaced(name: string): { plugin: string; own: string } | null {
  const i = name.indexOf(':');
  return i > 0 && i < name.length - 1 ? { plugin: name.slice(0, i), own: name.slice(i + 1) } : null;
}

/** A used skill: its own name and where it comes from ("Used skill triage (issue-kit)"). */
export interface SkillChip {
  name: string;
  from: SourceLabel | null;
}

const SKILL_KEY: Readonly<Record<Exclude<SourceKind, 'plugin' | 'builtin' | 'chat'>, MessageKey>> = {
  account: 'extensions.chip.skill.account',
  project: 'extensions.chip.skill.project',
  user: 'extensions.chip.skill.user',
  organization: 'extensions.chip.skill.organization',
};

/**
 * A `Skill` call's skill: an account skill (`anthropic-skills:…`), a plugin's
 * (`<plugin>:<name>`), else the source a context breakdown reported for it.
 */
export function skillChip(skill: string, report: ContextReport | null = null): SkillChip {
  const name = skill.replace(/^\//u, '');
  if (name.startsWith(ACCOUNT_PREFIX) && name.length > ACCOUNT_PREFIX.length)
    return { name: name.slice(ACCOUNT_PREFIX.length), from: { key: SKILL_KEY.account } };
  const ns = namespaced(name);
  if (ns) return { name: ns.own, from: { key: 'extensions.chip.skill.plugin', name: ns.plugin } };
  const item = report?.skills.items.find((i) => i.name === name);
  const kind = settingSource(item?.source);
  if (kind === 'plugin' && item?.pluginName)
    return { name, from: { key: 'extensions.chip.skill.plugin', name: item.pluginName } };
  if (kind === 'project' || kind === 'user' || kind === 'organization')
    return { name, from: { key: SKILL_KEY[kind] } };
  return { name, from: null };
}

/** A subagent: its own name and where the agent comes from. */
export interface AgentChip {
  name: string;
  from: SourceLabel | null;
}

const AGENT_KEY: Readonly<Record<Exclude<SourceKind, 'plugin' | 'account'>, MessageKey>> = {
  project: 'extensions.chip.project',
  user: 'extensions.chip.user',
  organization: 'extensions.chip.organization',
  chat: 'extensions.chip.chat',
  builtin: 'extensions.chip.builtin',
};

/**
 * A subagent's source: a plugin's agent by its `<plugin>:` name, else the source a context
 * breakdown reported for it. The breakdown lists the custom agents only, so an agent it does
 * not list is Claude Code's own; without a breakdown such an agent has no chip.
 */
export function agentChip(agentType: string, report: ContextReport | null = null): AgentChip {
  const ns = namespaced(agentType);
  if (ns) return { name: ns.own, from: { key: 'extensions.chip.plugin', name: ns.plugin } };
  if (!agentType) return { name: agentType, from: null };
  if (!report) return { name: agentType, from: null };
  const listed = report.agents.find((a) => a.agentType === agentType);
  if (!listed) return { name: agentType, from: { key: AGENT_KEY.builtin } };
  const kind = settingSource(listed.source);
  if (kind === 'plugin') return { name: agentType, from: { key: 'extensions.source.plugin' } };
  return { name: agentType, from: kind ? { key: AGENT_KEY[kind] } : null };
}
