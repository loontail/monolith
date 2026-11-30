// How full the context is, in three plain parts, and everything in it by size: what the Context
// panel's home and its "Everything by size" page show. The parts are sums of the kinds of the CLI's
// context report: Conversation is its Messages; Built in its own tools and system prompt (and a kind
// this panel does not know, which the CLI counts on its own); Added by you the instruction files,
// the MCP servers' tools and notes, the skills and the agents. Pure; the words come from the
// caller's `t`.

import type { ContextReport } from '$lib/chat/events';
import type { UsageTotals } from '$lib/chat/timeline.svelte';
import { baseName, share, type Translate } from './format';
import { sourceWord, type ServerItem } from './model';
import { counted, mcpByServer, type ContextPage } from './pages';
import { contextUse } from './usage';

export type SpaceGroup = 'conversation' | 'builtIn' | 'added';

/** The kinds of the report that are the user's own. */
const ADDED: ReadonlySet<string> = new Set([
  'memory_files',
  'skills',
  'mcp_tools',
  'mcp_instructions',
  'custom_agents',
]);

/** The part a kind of the report (`categories[].id`) belongs to. */
export function groupOf(id: string | null): SpaceGroup {
  if (id === 'messages') return 'conversation';
  return id !== null && ADDED.has(id) ? 'added' : 'builtIn';
}

export interface Space {
  used: number;
  window: number | null;
  /** Where the CLI compacts on its own; null while no report said it, or it does not. */
  compactAt: number | null;
  /** What is left before it compacts, else before the window is full; null without either. */
  left: number | null;
  /** Little is left (`contextUse`): the figure and the bar take the attention tone. */
  low: boolean;
  /** The parts' tokens; null before a context report. */
  parts: Readonly<Record<SpaceGroup, number>> | null;
  /** What the CLI keeps free to compact in: the report's buffer, else the window past `compactAt`. */
  kept: number | null;
}

/**
 * How full the context is and of what: `contextUse`'s figures, and the parts as the latest report
 * counts them. A turn that came after the report changed the conversation only: it takes what the
 * turn counts that the other parts do not.
 */
export function spaceOf(
  usage: Pick<UsageTotals, 'contextTokens' | 'contextWindow' | 'contextAt'>,
  report: { report: ContextReport; at: number } | null,
): Space | null {
  const use = contextUse(usage, report);
  if (!use) return null;
  const r = report?.report ?? null;
  const compactAt = use.autoCompactAt;
  const of = compactAt ?? use.window;
  let parts: Record<SpaceGroup, number> | null = null;
  if (r && report) {
    parts = { conversation: 0, builtIn: 0, added: 0 };
    for (const c of r.categories) if (c.kind === 'used' && c.tokens > 0) parts[groupOf(c.id)] += c.tokens;
    if (usage.contextAt !== null && usage.contextAt > report.at)
      parts.conversation = Math.max(0, use.used - parts.builtIn - parts.added);
  }
  const buffer = r?.categories.find((c) => c.kind === 'buffer')?.tokens ?? null;
  const kept =
    compactAt === null
      ? null
      : (buffer ?? (use.window !== null ? Math.max(0, use.window - compactAt) : null));
  return {
    used: use.used,
    window: use.window,
    compactAt,
    left: of === null ? null : Math.max(0, of - use.used),
    low: use.low,
    parts,
    kept,
  };
}

/** One part of the bar, of the window, 0 to 100. */
export interface BarPart {
  group: SpaceGroup | 'used';
  percent: number;
}

export interface SpaceBar {
  /** The parts in order; one `used` part before a report told them. */
  parts: BarPart[];
  /** What is kept for compacting, at the bar's end; null when it does not compact. */
  kept: number | null;
  /** Where it compacts; null when it does not. */
  mark: number | null;
}

const ofWindow = (tokens: number, window: number): number =>
  Math.max(0, Math.min(100, (tokens / window) * 100));

/**
 * The bar of the window: the parts take what is used together, in their proportions (the CLI's
 * kinds need not add up to its total); null without a window.
 */
export function spaceBar(space: Space): SpaceBar | null {
  const window = space.window;
  if (window === null || window <= 0) return null;
  const used = ofWindow(space.used, window);
  const p = space.parts;
  const sum = p ? p.conversation + p.builtIn + p.added : 0;
  const parts: BarPart[] =
    p && sum > 0
      ? (['conversation', 'builtIn', 'added'] as const)
          .filter((group) => p[group] > 0)
          .map((group) => ({ group, percent: (used * p[group]) / sum }))
      : [{ group: 'used', percent: used }];
  return {
    parts,
    kept: space.kept === null ? null : ofWindow(space.kept, window),
    mark: space.compactAt === null ? null : ofWindow(space.compactAt, window),
  };
}

/** What a row of "Everything by size" does when pressed. */
export type SizeAction =
  { kind: 'page'; page: ContextPage } | { kind: 'file'; path: string } | { kind: 'reveal'; item: string };

/** One row of "Everything by size": a thing that takes room in the context. */
export interface SizeRow {
  key: string;
  group: SpaceGroup;
  name: string;
  /** What it is and where it comes from. */
  note: string;
  tokens: number;
  value: string;
  /** The conversation: Compact… stands at its end. */
  compact?: true;
  action: SizeAction | null;
  /** The whole of what the row names (a file's path). */
  title?: string;
}

export interface SizeInput {
  report: ContextReport;
  /** The conversation's tokens (`Space.parts`), newer than the report's when a turn came since. */
  conversation: number;
  /** The chat's servers, for their names and where they come from. */
  servers: readonly ServerItem[];
}

/** An instruction file's layer, as a word: `project`, `account`. */
function fileWhere(type: string, t: Translate): string {
  switch (type.toLowerCase()) {
    case 'project':
      return t('ctx.source.project');
    case 'user':
      return t('ctx.source.account');
    case 'local':
      return t('ctx.source.local');
    case 'managed':
    case 'policy':
    case 'enterprise':
      return t('ctx.source.organization');
    default:
      return type.toLowerCase();
  }
}

/** `plugin:<p>:<name>`'s own name. */
const serverName = (name: string): string => /^plugin:[^:]+:(.+)$/u.exec(name)?.[1] ?? name;

/**
 * Everything that takes room in the context, the largest first: the conversation (Compact… at its
 * end), the CLI's own tools and instructions, each instruction file, the skills as one row (their
 * page behind it), each MCP server (its tools and notes together), each agent. A kind the report
 * counts without listing what it holds is one row of its own.
 */
export function sizeRows(input: SizeInput, t: Translate): SizeRow[] {
  const { report } = input;
  const rows: SizeRow[] = [];
  const add = (row: Omit<SizeRow, 'value'>): void => {
    if (row.tokens > 0) rows.push({ ...row, value: share(row.tokens) });
  };
  const category = (id: string): number =>
    report.categories.find((c) => c.kind === 'used' && c.id === id)?.tokens ?? 0;

  add({
    key: 'messages',
    group: 'conversation',
    name: t('ctx.space.conversation'),
    note: t('ctx.size.conversationNote'),
    tokens: input.conversation,
    compact: true,
    action: null,
  });
  const own: Readonly<Record<string, [Parameters<Translate>[0], Parameters<Translate>[0]]>> = {
    system_tools: ['ctx.size.tools', 'ctx.size.toolsNote'],
    system_prompt: ['ctx.size.prompt', 'ctx.size.promptNote'],
  };
  for (const c of report.categories) {
    if (c.kind !== 'used' || c.id === 'messages' || (c.id !== null && ADDED.has(c.id))) continue;
    const words = c.id === null ? undefined : own[c.id];
    add({
      key: `kind:${c.id ?? c.name}`,
      group: 'builtIn',
      name: words ? t(words[0]) : c.name,
      note: words ? t(words[1]) : t('ctx.size.otherNote'),
      tokens: c.tokens,
      action: null,
    });
  }

  // Instruction files.
  for (const f of report.memoryFiles)
    add({
      key: `file:${f.path}`,
      group: 'added',
      name: baseName(f.path),
      note: t('ctx.size.file', { where: fileWhere(f.type, t) }),
      tokens: f.tokens,
      action: f.path ? { kind: 'file', path: f.path } : null,
      title: f.path,
    });
  if (report.memoryFiles.length === 0)
    add({
      key: 'kind:memory_files',
      group: 'added',
      name: t('ctx.size.files'),
      note: t('ctx.size.filesNote'),
      tokens: category('memory_files'),
      action: null,
    });

  // The skills, as one row.
  const skills = report.skills;
  const listed = skills.included ?? skills.items.length;
  add({
    key: 'skills',
    group: 'added',
    name:
      listed > 0 ? counted(listed, 'ctx.home.skills.one', 'ctx.home.skills.many', t) : t('ctx.group.skills'),
    note: skills.items.length > 0 ? skills.items.map((s) => s.name).join(', ') : t('ctx.size.skillsNote'),
    tokens: category('skills') || skills.tokens || skills.items.reduce((n, s) => n + s.tokens, 0),
    action: { kind: 'page', page: 'usage:skills' },
  });

  // The MCP servers: their tools in the context and their notes.
  const notes = new Map(report.mcpInstructions.map((n) => [n.serverName, n.tokens]));
  const tools = new Map(mcpByServer(report).map((s) => [s.server, s]));
  for (const name of new Set([...tools.keys(), ...notes.keys()])) {
    const own = tools.get(name);
    const item = input.servers.find((s) => s.server === name) ?? null;
    const count = own?.tools.length ?? 0;
    add({
      key: `server:${name}`,
      group: 'added',
      name: item?.name ?? serverName(name),
      note: [
        t('ctx.size.server'),
        item?.source ?? null,
        count > 0 ? counted(count, 'ctx.tools.count.one', 'ctx.tools.count.many', t) : null,
      ]
        .filter((x): x is string => !!x)
        .join(' · '),
      tokens: (own?.tokens ?? 0) + (notes.get(name) ?? 0),
      action: item ? { kind: 'reveal', item: item.key } : null,
    });
  }
  if (tools.size === 0)
    add({
      key: 'kind:mcp_tools',
      group: 'added',
      name: t('ctx.size.serverTools'),
      note: t('ctx.size.serverToolsNote'),
      tokens: category('mcp_tools'),
      action: null,
    });
  if (notes.size === 0)
    add({
      key: 'kind:mcp_instructions',
      group: 'added',
      name: t('ctx.size.serverNotes'),
      note: t('ctx.size.serverNotesNote'),
      tokens: category('mcp_instructions'),
      action: null,
    });

  // Agents.
  for (const a of report.agents) {
    const plugin = a.pluginId?.split('@')[0] ?? null;
    const where =
      a.source === 'plugin' && plugin ? t('ctx.source.plugin', { name: plugin }) : sourceWord(a.source, t);
    add({
      key: `agent:${a.agentType}`,
      group: 'added',
      name: a.agentType.includes(':') ? a.agentType.slice(a.agentType.indexOf(':') + 1) : a.agentType,
      note: [t('ctx.size.agent'), where].filter((x): x is string => !!x).join(' · '),
      tokens: a.tokens,
      action: a.path ? { kind: 'file', path: a.path } : null,
      ...(a.path ? { title: a.path } : {}),
    });
  }
  if (report.agents.length === 0)
    add({
      key: 'kind:custom_agents',
      group: 'added',
      name: t('ctx.group.agents'),
      note: t('ctx.size.agentsNote'),
      tokens: category('custom_agents'),
      action: null,
    });

  return rows.sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
}
