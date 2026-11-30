// What the pages of the Context panel share of what the chat loaded: its MCP servers, skills,
// instruction files, hooks, agents and plugins as the Loaded page lists them, and whether each
// group's sources told anything yet. The home counts them and gathers their problems, the pages of
// the context's consumers list them with their tokens. Call while a component initializes.

import type { ContextReport } from '$lib/chat/events';
import {
  agentItems,
  hookItems,
  instructionItems,
  pluginItems,
  serverItems,
  skillItems,
  toolCalls,
  usedSkills,
  type AgentItem,
  type FileItem,
  type HookItem,
  type PluginItem,
  type ServerItem,
  type SkillItem,
} from '$lib/context/model';
import { i18n } from '$lib/i18n/index.svelte';
import type { ContextFileProblem } from '$lib/ipc/bindings';
import { sessions } from '$lib/stores';
import type { LiveSession } from '$lib/stores/sessions.svelte';

export interface LoadedView {
  readonly report: ContextReport | null;
  readonly servers: ServerItem[];
  /** This conversation's calls per tool. */
  readonly calls: ReadonlyMap<string, { count: number; ms: number }>;
  readonly skills: SkillItem[];
  /** Null until a context report came. */
  readonly files: FileItem[] | null;
  readonly hooks: HookItem[];
  /** Settings files that could not be read. */
  readonly problems: readonly ContextFileProblem[];
  readonly agents: AgentItem[];
  readonly plugins: PluginItem[];
  /** The chat's process runs and is starting. */
  readonly starting: boolean;
  /** The CLI's init came: the context holds something, if not told how much. */
  readonly initCame: boolean;
  /** The servers' sources told something; they are read now. */
  readonly mcpKnown: boolean;
  readonly mcpReading: boolean;
  /** The report's sources (init, the report) told something; the report is read now. */
  readonly reportKnown: boolean;
  readonly reportReading: boolean;
}

export function loadedView(get: () => LiveSession): LoadedView {
  const t = i18n.t;
  const session = $derived(get());
  const ext = $derived(session.parts.extensions);
  const part = $derived(session.parts.context);
  const running = $derived(session.running);
  const starting = $derived(running && session.state === 'starting');
  const report = $derived(session.timeline.contextReport?.report ?? null);
  // What each group's sources told so far. Claude Code sends its init with the first message; until
  // it came a chat knows its servers from `mcp_status`, its skills, files and agents from the
  // context report and the `initialize` catalog, and its plugins only from an init.
  const initCame = $derived(ext.loaded !== null);

  const servers = $derived(
    serverItems(
      {
        initServers: session.init?.mcpServers ?? [],
        part: ext,
        choices: ext.choices,
        launched: ext.launched,
        running,
        files: part.files,
      },
      t,
    ),
  );
  const calls = $derived(toolCalls(session.timeline.items));
  const used = $derived(
    usedSkills(session.timeline.items, [
      ...(ext.loaded?.skills ?? []),
      ...(report?.skills.items.map((s) => s.name) ?? []),
    ]),
  );
  const skills = $derived(
    skillItems({ init: ext.loaded, report, used, choices: ext.choices, files: part.files }, t),
  );
  const files = $derived(instructionItems(report, t));
  const hooks = $derived(hookItems({ files: part.files, runs: part.hookRuns }, t).items);
  const agents = $derived(agentItems(ext.loaded, ext.catalog, report, t));
  const plugins = $derived(
    pluginItems(
      { init: ext.loaded, files: part.files, choices: ext.choices, launched: ext.launched, running },
      t,
    ),
  );

  return {
    get report() {
      return report;
    },
    get servers() {
      return servers;
    },
    get calls() {
      return calls;
    },
    get skills() {
      return skills;
    },
    get files() {
      return files;
    },
    get hooks() {
      return hooks;
    },
    get problems() {
      return part.files?.problems ?? [];
    },
    get agents() {
      return agents;
    },
    get plugins() {
      return plugins;
    },
    get starting() {
      return starting;
    },
    get initCame() {
      return initCame;
    },
    get mcpKnown() {
      return initCame || ext.serversAt !== null;
    },
    get mcpReading() {
      return starting || ext.viewing;
    },
    get reportKnown() {
      return initCame || report !== null;
    },
    get reportReading() {
      return starting || sessions.usage.viewing.has(session.id);
    },
  };
}
